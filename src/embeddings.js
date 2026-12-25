/**
 * Optional embedding retrieval through an OpenAI-compatible `/embeddings` API.
 *
 * The plugin stays offline by default. When the person enables this feature and
 * supplies a base URL plus model, queries and record texts are sent to that
 * endpoint to obtain vectors, and the ranking blends vector cosine similarity
 * with the existing lexical score. Vectors are cached under
 * `<storage>/.cache/embeddings.json` keyed by model + SHA-256 of the text.
 *
 * Every failure is non-fatal: callers fall back to lexical ranking and surface
 * the error in the result metadata without blocking search or recall.
 */

import { createHash } from 'node:crypto'
import { asText } from './frontmatter.js'
import { nowIso, truncate } from './util.js'

export const EMBEDDING_CACHE_PATH = '.cache/embeddings.json'
const CACHE_VERSION = 1
const MAX_CACHE_ENTRIES = 800
const BATCH_SIZE = 32
const MAX_TEXT_CHARS = 1800

export function embeddingEndpoint(baseUrl) {
  const raw = asText(baseUrl).replace(/\/+$/, '')
  if (raw === '') return ''
  return /\/embeddings$/i.test(raw) ? raw : `${raw}/embeddings`
}

export function embeddingConfigured(settings) {
  return Boolean(
    settings &&
      settings.embeddingEnabled &&
      asText(settings.embeddingBaseUrl) !== '' &&
      asText(settings.embeddingModel) !== '',
  )
}

/** Describes the effective embedding configuration without exposing the API key. */
export function embeddingStatus(settings) {
  return {
    enabled: Boolean(settings?.embeddingEnabled),
    configured: embeddingConfigured(settings),
    model: asText(settings?.embeddingModel),
    baseUrl: asText(settings?.embeddingBaseUrl),
    endpoint: embeddingEndpoint(settings?.embeddingBaseUrl),
    weight: Number(settings?.embeddingWeight ?? 0.5),
    timeoutMs: Number(settings?.embeddingTimeoutMs ?? 8000),
    cachePath: EMBEDDING_CACHE_PATH,
  }
}

/** Text that represents a record for embedding. */
export function embeddingTextFor(record) {
  return truncate(
    [
      asText(record?.title),
      asText(record?.summary),
      (record?.tags ?? []).join(' '),
      (record?.keywords ?? []).join(' '),
      asText(record?.body ?? record?.preview ?? ''),
    ]
      .filter((part) => part !== '')
      .join('\n'),
    MAX_TEXT_CHARS,
  )
}

function sha256(text) {
  return createHash('sha256').update(String(text)).digest('hex')
}

function cacheKey(model, text) {
  return `${model}::${sha256(text)}`
}

function validVector(value) {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'number' && Number.isFinite(item))
}

function cosine(left, right) {
  if (!validVector(left) || !validVector(right) || left.length !== right.length) return 0
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let i = 0; i < left.length; i += 1) {
    dot += left[i] * right[i]
    leftNorm += left[i] * left[i]
    rightNorm += right[i] * right[i]
  }
  if (leftNorm === 0 || rightNorm === 0) return 0
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm))
}

async function readCache(vault) {
  try {
    const raw = await vault.readText(EMBEDDING_CACHE_PATH)
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object') {
      return { version: CACHE_VERSION, entries: parsed.entries }
    }
  } catch {
    // Missing or unreadable cache is simply rebuilt.
  }
  return { version: CACHE_VERSION, entries: {} }
}

async function saveCache(vault, cache) {
  try {
    const entries = Object.entries(cache.entries)
      .sort((a, b) => Number(b[1]?.at ?? 0) - Number(a[1]?.at ?? 0))
      .slice(0, MAX_CACHE_ENTRIES)
    const payload = { version: CACHE_VERSION, updatedAt: nowIso(), entries: Object.fromEntries(entries) }
    await vault.writeText(EMBEDDING_CACHE_PATH, `${JSON.stringify(payload, null, 2)}\n`, { silent: true })
  } catch {
    // A cache-write failure must not fail retrieval.
  }
}

function apiKeyFor(settings) {
  return (
    asText(settings?.embeddingApiKey) ||
    (typeof process !== 'undefined' && process.env ? asText(process.env.DSH_OBSIDIAN_MEMORY_EMBEDDING_API_KEY) : '')
  )
}

async function requestEmbeddings({ settings, texts, fetchImpl }) {
  const endpoint = embeddingEndpoint(settings.embeddingBaseUrl)
  const model = asText(settings.embeddingModel)
  const timeoutMs = Number(settings.embeddingTimeoutMs) || 8000
  const doFetch = fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
  if (typeof doFetch !== 'function') throw new Error('fetch is unavailable in this runtime')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  if (typeof timer.unref === 'function') timer.unref()
  try {
    const headers = { 'content-type': 'application/json' }
    const apiKey = apiKeyFor(settings)
    if (apiKey) headers.authorization = `Bearer ${apiKey}`
    let response
    try {
      response = await doFetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model, input: texts }),
        signal: controller.signal,
      })
    } catch (error) {
      if (error && (error.name === 'AbortError' || /aborted/i.test(String(error.message)))) {
        throw new Error(`Embedding request timed out after ${timeoutMs} ms`)
      }
      throw new Error(`Embedding request failed: ${error?.message ?? error}`)
    }
    if (!response || !response.ok) {
      let detail = ''
      try {
        detail = await response.text()
      } catch {
        detail = ''
      }
      const suffix = detail ? `: ${truncate(detail.replace(/\s+/g, ' '), 240)}` : ''
      throw new Error(`Embedding endpoint returned HTTP ${response?.status ?? '?'}${suffix}`)
    }
    const payload = await response.json()
    let vectors = []
    if (payload && Array.isArray(payload.data)) {
      const sorted = [...payload.data]
      if (sorted.every((item) => item && typeof item.index === 'number')) sorted.sort((a, b) => a.index - b.index)
      vectors = sorted.map((item) => item?.embedding)
    } else if (payload && Array.isArray(payload.embeddings)) {
      vectors = payload.embeddings
    }
    if (vectors.length !== texts.length || !vectors.every(validVector)) {
      throw new Error(`Embedding endpoint returned ${vectors.length} invalid vectors for ${texts.length} inputs`)
    }
    return vectors
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Resolves vectors for the given texts, using the on-disk cache and embedding
 * only missing texts. Returns vectors keyed by the original text.
 */
async function resolveVectors({ vault, settings, texts, fetchImpl }) {
  const model = asText(settings.embeddingModel)
  const unique = []
  const seen = new Set()
  for (const text of texts) {
    const value = asText(text)
    if (value === '') continue
    if (seen.has(value)) continue
    seen.add(value)
    unique.push(value)
  }
  const cache = await readCache(vault)
  const vectors = new Map()
  const missing = []
  let cached = 0
  for (const text of unique) {
    const key = cacheKey(model, text)
    const entry = cache.entries[key]
    if (entry && validVector(entry.vector)) {
      vectors.set(text, entry.vector)
      cached += 1
    } else {
      missing.push({ text, key })
    }
  }
  let added = 0
  let dirty = false
  for (let offset = 0; offset < missing.length; offset += BATCH_SIZE) {
    const batch = missing.slice(offset, offset + BATCH_SIZE)
    const embedded = await requestEmbeddings({
      settings,
      texts: batch.map((item) => item.text),
      fetchImpl,
    })
    for (let index = 0; index < batch.length; index += 1) {
      const item = batch[index]
      const vector = embedded[index]
      cache.entries[item.key] = { vector, at: Date.now() }
      vectors.set(item.text, vector)
      added += 1
      dirty = true
    }
  }
  if (dirty) await saveCache(vault, cache)
  return { vectors, cached, added, total: unique.length }
}

/**
 * Computes query/record vector scores for ranking. Never throws: an empty score
 * map plus an error message signals "fall back to lexical ranking".
 */
export async function buildVectorScores({ vault, settings, query, records = [], fetchImpl }) {
  if (!embeddingConfigured(settings)) {
    return { enabled: Boolean(settings?.embeddingEnabled), configured: false, used: false, scores: new Map(), error: '', added: 0, cached: 0 }
  }
  const text = asText(query).trim()
  if (text === '' || records.length === 0) {
    return { enabled: true, configured: true, used: false, scores: new Map(), error: '', added: 0, cached: 0 }
  }
  try {
    const recordTexts = records.map((record) => embeddingTextFor(record))
    const resolved = await resolveVectors({
      vault,
      settings,
      texts: [text, ...recordTexts],
      fetchImpl,
    })
    const queryVector = resolved.vectors.get(text)
    const scores = new Map()
    for (let index = 0; index < records.length; index += 1) {
      const recordVector = resolved.vectors.get(recordTexts[index])
      if (!recordVector || !queryVector) continue
      scores.set(records[index].path, cosine(queryVector, recordVector))
    }
    return {
      enabled: true,
      configured: true,
      used: scores.size > 0,
      scores,
      error: '',
      added: resolved.added,
      cached: resolved.cached,
    }
  } catch (error) {
    return {
      enabled: true,
      configured: true,
      used: false,
      scores: new Map(),
      error: error?.message ?? String(error),
      added: 0,
      cached: 0,
    }
  }
}

/** Embeds every record text (used by the "warm embedding cache" action). */
export async function warmEmbeddings({ vault, settings, records = [], fetchImpl }) {
  const total = records.length
  if (!settings?.embeddingEnabled) return { enabled: false, configured: false, total, added: 0, cached: 0, error: '' }
  if (!embeddingConfigured(settings)) {
    return { enabled: true, configured: false, total, added: 0, cached: 0, error: 'Embedding endpoint or model is not configured' }
  }
  try {
    const texts = records.map((record) => embeddingTextFor(record)).filter((text) => text !== '')
    const resolved = await resolveVectors({ vault, settings, texts, fetchImpl })
    return {
      enabled: true,
      configured: true,
      total,
      added: resolved.added,
      cached: resolved.cached,
      error: '',
    }
  } catch (error) {
    return { enabled: true, configured: true, total, added: 0, cached: 0, error: error?.message ?? String(error) }
  }
}
