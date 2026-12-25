/**
 * Retrieval scoring.
 *
 * Two signals are combined: weighted keyword hits over the record fields, and a
 * term-frequency cosine similarity over the same token set. The second signal is
 * a lexical bag-of-words similarity, not a vector-embedding model — this plugin
 * runs fully offline and ships no embedding runtime, so it must not be described
 * as semantic search in the embedding sense.
 */

import { asText } from './frontmatter.js'
import { normalizeText, oneLine } from './util.js'

const FIELD_WEIGHTS = {
  title: 6,
  keywords: 5,
  tags: 4,
  summary: 2.5,
  body: 1,
}

const CJK_RUN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]+/g
const LATIN_RUN = /[a-z0-9][a-z0-9_+#.-]*/g

/**
 * Tokenizes text into weighted terms: latin/digit words at full weight, CJK
 * bigrams at full weight, and single CJK characters at a reduced weight so a
 * one-character query still matches.
 */
export function tokenize(text) {
  const normalized = normalizeText(text)
  const tokens = new Map()
  const bump = (token, weight) => {
    if (token.length === 0) return
    tokens.set(token, Math.max(tokens.get(token) ?? 0, weight))
  }
  for (const match of normalized.matchAll(LATIN_RUN)) {
    const word = match[0].replace(/^[.-]+|[.-]+$/g, '')
    if (word.length >= 2 || /[0-9]/.test(word)) bump(word, 1)
  }
  for (const match of normalized.matchAll(CJK_RUN)) {
    const run = match[0]
    if (run.length === 1) {
      bump(run, 0.5)
      continue
    }
    for (let i = 0; i < run.length - 1; i += 1) bump(run.slice(i, i + 2), 1)
    if (run.length <= 4) bump(run, 0.6)
  }
  return tokens
}

function countOccurrences(haystack, needle) {
  if (needle === '' || haystack === '') return 0
  let count = 0
  let index = haystack.indexOf(needle)
  while (index !== -1) {
    count += 1
    if (count >= 12) break
    index = haystack.indexOf(needle, index + needle.length)
  }
  return count
}

function documentText(record) {
  return {
    title: normalizeText(record.title),
    keywords: normalizeText((record.keywords ?? []).join(' ')),
    tags: normalizeText((record.tags ?? []).join(' ')),
    summary: normalizeText(record.summary),
    body: normalizeText(record.body ?? record.preview ?? ''),
  }
}

/** Cosine similarity between the query terms and the document terms. */
function cosine(queryTokens, docText) {
  const docTokens = tokenize(
    `${docText.title} ${docText.keywords} ${docText.tags} ${docText.summary} ${docText.body}`,
  )
  if (docTokens.size === 0) return 0
  let dot = 0
  let qNorm = 0
  let dNorm = 0
  let matched = 0
  for (const [token, weight] of queryTokens) {
    qNorm += weight * weight
    const docWeight = docTokens.get(token) ?? 0
    if (docWeight > 0) {
      dot += weight * docWeight
      matched += 1
    }
  }
  for (const weight of docTokens.values()) dNorm += weight * weight
  if (qNorm === 0 || dNorm === 0 || matched === 0) return 0
  // A single shared rare term is strong evidence in short records; scale up a
  // little so one decisive match is not buried by unrelated long documents.
  const raw = dot / (Math.sqrt(qNorm) * Math.sqrt(dNorm))
  return Math.min(1, raw * (1 + matched / (matched + 2)))
}

/** Weighted field score, squashed into [0, 1). */
function keywordScore(queryTokens, docText) {
  let score = 0
  for (const [token, weight] of queryTokens) {
    for (const [field, fieldWeight] of Object.entries(FIELD_WEIGHTS)) {
      const count = countOccurrences(docText[field], token)
      if (count > 0) score += fieldWeight * weight * Math.min(count, 4)
    }
  }
  if (score === 0) return 0
  return score / (score + 8)
}

/**
 * Segments a window of text into highlighted and plain runs.
 * @returns {Array<{ text: string, hit: boolean }>}
 */
export function makeSnippet(text, queryTokens, maxLength = 220) {
  const source = asText(text).replace(/\s+/g, ' ')
  if (source === '') return []
  const tokens = [...queryTokens.keys()].filter((token) => token.length > 0)
  if (tokens.length === 0) {
    return [{ text: source.length > maxLength ? `${source.slice(0, maxLength)}…` : source, hit: false }]
  }
  const ranges = []
  const normalized = normalizeText(source)
  for (const token of tokens) {
    let index = normalized.indexOf(token)
    while (index !== -1) {
      ranges.push([index, index + token.length])
      if (ranges.length > 200) break
      index = normalized.indexOf(token, index + token.length)
    }
  }
  if (ranges.length === 0) {
    return [{ text: source.length > maxLength ? `${source.slice(0, maxLength)}…` : source, hit: false }]
  }
  ranges.sort((a, b) => a[0] - b[0])
  const merged = []
  for (const range of ranges) {
    const last = merged[merged.length - 1]
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1])
    else merged.push([...range])
  }
  // Expand the selected window to cover nearby matches when the caller allows
  // a larger detail budget, instead of showing only one tiny hit window.
  let best = merged[0]
  let bestCover = 0
  for (const start of merged) {
    let cover = 0
    for (const range of merged) {
      if (range[0] >= start[0] && range[1] <= start[0] + maxLength) {
        cover += Math.min(range[1], start[0] + maxLength) - Math.max(range[0], start[0])
      }
    }
    if (cover > bestCover) {
      bestCover = cover
      best = start
    }
  }
  let windowStart = Math.max(0, best[0] - Math.floor((maxLength - (best[1] - best[0])) / 2))
  let windowEnd = Math.min(source.length, windowStart + maxLength)
  windowStart = Math.max(0, Math.min(windowStart, windowEnd - maxLength))
  const window = source.slice(windowStart, windowEnd)
  const offset = windowStart
  const segments = []
  let cursor = 0
  for (const [start, end] of merged) {
    const localStart = Math.max(0, start - offset)
    const localEnd = Math.min(window.length, end - offset)
    if (localEnd <= localStart) continue
    if (localStart > cursor) segments.push({ text: window.slice(cursor, localStart), hit: false })
    segments.push({ text: window.slice(localStart, localEnd), hit: true })
    cursor = localEnd
  }
  if (cursor < window.length) segments.push({ text: window.slice(cursor), hit: false })
  if (windowStart > 0) segments[0] = { ...segments[0], text: `…${segments[0].text}` }
  const last = segments[segments.length - 1]
  if (windowEnd < source.length) segments[segments.length - 1] = { ...last, text: `${last.text}…` }
  return segments
}

/** Strips Markdown frontmatter and collapses blank lines for readable detail snippets. */
export function readableBody(text) {
  const raw = String(text ?? '')
  const body = raw.startsWith('---')
    ? raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
    : raw
  return body.replace(/\r?\n{3,}/g, '\n\n').trim()
}

/** Builds a longer result detail: summary plus expanded body around every query hit. */
export function detailSnippet(record, queryTokens, { maxLength = 1200, maxBodyChars = 4000 } = {}) {
  const summary = oneLine(record.summary || '', 400)
  const bodyText = readableBody(record.body ?? record.preview ?? '')
  const tokens = [...queryTokens.keys()].filter((token) => token.length > 0)
  const normalized = normalizeText(bodyText)
  const hitPositions = []
  for (const token of tokens) {
    let index = normalized.indexOf(token)
    while (index !== -1) {
      hitPositions.push(index)
      if (hitPositions.length > 400) break
      index = normalized.indexOf(token, index + token.length)
    }
  }
  let bodyWindow = bodyText
  if (hitPositions.length > 0 && bodyText.length > maxLength) {
    hitPositions.sort((a, b) => a - b)
    // Pick the densest window of hits, then center on the first hit in it.
    let bestStart = 0
    let bestCount = 0
    for (const start of hitPositions) {
      const count = hitPositions.filter((pos) => pos >= start && pos < start + maxLength).length
      if (count > bestCount) {
        bestCount = count
        bestStart = start
      }
    }
    const center = hitPositions.find((pos) => pos >= bestStart) ?? bestStart
    const start = Math.max(0, center - Math.floor(maxLength / 3))
    bodyWindow = bodyText.slice(start, Math.min(bodyText.length, start + maxLength))
  } else if (bodyText.length > maxBodyChars) {
    bodyWindow = bodyText.slice(0, maxBodyChars)
  }
  const bodySegments = makeSnippet(bodyWindow, queryTokens, maxLength)
  const segments = []
  if (summary !== '') {
    segments.push(...makeSnippet(summary, queryTokens, 400))
    segments.push({ text: '\n', hit: false })
  }
  segments.push(...bodySegments)
  return segments
}

/** Plain cosine similarity between the token sets of two texts (0..1). */
export function tokenSimilarity(left, right) {
  const a = tokenize(left)
  const b = tokenize(right)
  if (a.size === 0 || b.size === 0) return 0
  let dot = 0
  let aNorm = 0
  let bNorm = 0
  for (const [token, weight] of a) {
    aNorm += weight * weight
    const other = b.get(token)
    if (other) dot += weight * other
  }
  for (const weight of b.values()) bNorm += weight * weight
  return dot / (Math.sqrt(aNorm) * Math.sqrt(bNorm))
}

/**
 * Ranks records against a query.
 * @param {Array<object>} records
 * @param {string} query
 * @param {{ limit?: number, semantic?: boolean, minScore?: number, vectorScores?: Map<string, number>|Record<string, number>, vectorWeight?: number, detailLength?: number }} options
 */
export function searchRecords(records, query, options = {}) {
  const { limit = 8, semantic = true, minScore = 0.012, vectorScores, vectorWeight = 0.5, detailLength = 1200 } = options
  const weight = Math.min(1, Math.max(0, Number.isFinite(vectorWeight) ? vectorWeight : 0.5))
  const lookup = (path) => {
    if (!vectorScores) return undefined
    if (typeof vectorScores.get === 'function') return vectorScores.get(path)
    return vectorScores[path]
  }
  const queryTokens = tokenize(query)
  if (queryTokens.size === 0) return []
  const scored = []
  for (const record of records) {
    const docText = documentText(record)
    const keyword = keywordScore(queryTokens, docText)
    const cos = semantic ? cosine(queryTokens, docText) : 0
    const lexical = semantic ? keyword * 0.65 + cos * 0.35 : keyword
    const rawVector = lookup(record.path)
    const hasVector = typeof rawVector === 'number' && Number.isFinite(rawVector)
    const vector = hasVector ? Math.max(0, Math.min(1, rawVector)) : undefined
    const score = hasVector ? lexical * (1 - weight) + vector * weight : lexical
    if (score < minScore) continue
    scored.push({
      record,
      score,
      keyword,
      cosine: cos,
      vector,
    })
  }
  scored.sort((a, b) => b.score - a.score || String(b.record.updated).localeCompare(String(a.record.updated)))
  return scored.slice(0, limit).map(({ record, score, keyword, cosine: cos, vector }) => ({
    path: record.path,
    id: record.id,
    title: record.title,
    type: record.type,
    status: record.status,
    tags: record.tags,
    keywords: record.keywords,
    summary: record.summary,
    updated: record.updated,
    projectId: record.projectId,
    projectTitle: record.projectTitle,
    score: Number(score.toFixed(4)),
    keywordScore: Number(keyword.toFixed(4)),
    similarity: Number(cos.toFixed(4)),
    vectorScore: vector === undefined ? null : Number(vector.toFixed(4)),
    usedVector: vector !== undefined,
    snippet: makeSnippet(record.summary || record.body || record.preview || '', queryTokens),
    detail: detailSnippet(record, queryTokens, { maxLength: detailLength }),
    bodySnippet: makeSnippet(record.body || record.preview || '', queryTokens),
  }))
}
