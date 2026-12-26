/**
 * Generic record layer shared by the three libraries.
 *
 * A record is exactly one Markdown file with a standardized frontmatter block:
 * type, title, tags, created, updated, keywords, summary (plus optional
 * project/status/facet/expires/source). The filename is the record id.
 */

import { asList, asText, parseDocument, stringifyDocument } from './frontmatter.js'
import { oneLine, nowIso, slugifyTitle, truncate } from './util.js'
import { VaultError } from './vault.js'

export const REQUIRED_FIELDS = ['type', 'title', 'tags', 'created', 'updated', 'keywords', 'summary']

export const RECORD_STATUS = ['active', 'archived', 'expired', 'candidate']

/** Normalizes a parsed document into the record shape used everywhere else. */
export function normalizeRecord(path, parsed, fallbackType) {
  const data = parsed.data ?? {}
  const body = parsed.body ?? ''
  const title = asText(data.title) || path.split('/').pop().replace(/\.md$/i, '')
  const summary = asText(data.summary) || oneLine(body, 160)
  return {
    path,
    id: asText(data.id) || path.split('/').pop().replace(/\.md$/i, ''),
    type: asText(data.type) || fallbackType || '',
    title,
    tags: asList(data.tags),
    keywords: asList(data.keywords),
    summary,
    created: asText(data.created),
    updated: asText(data.updated),
    status: asText(data.status) || 'active',
    project: asText(data.project),
    facet: asText(data.facet),
    source: asText(data.source),
    expires: asText(data.expires),
    body,
    frontmatter: data,
    malformed: !parsed.hasFrontmatter || (parsed.errors?.length ?? 0) > 0,
    problems: collectProblems(data, parsed),
  }
}

function problem(code, message, extra) {
  return { code, message, ...(extra || {}) }
}

function collectProblems(data, parsed) {
  const problems = []
  if (parsed.errors?.length) {
    for (const error of parsed.errors) {
      problems.push(typeof error === 'string' ? problem('FRONTMATTER_SYNTAX', error) : error)
    }
  } else if (!parsed.hasFrontmatter) {
    problems.push(problem('NO_FRONTMATTER', '缺少 frontmatter'))
  } else {
    for (const field of REQUIRED_FIELDS) {
      const value = data[field]
      // `tags` and `keywords` may legitimately be empty lists; only a missing key
      // is a problem there.
      if (field === 'tags' || field === 'keywords') {
        if (value === undefined || value === null) problems.push(problem('MISSING_FIELD', `缺少字段 ${field}`, { field }))
        continue
      }
      const missing =
        value === undefined ||
        value === null ||
        (typeof value === 'string' && value.trim() === '') ||
        (Array.isArray(value) && value.length === 0)
      if (missing) problems.push(problem('MISSING_FIELD', `缺少字段 ${field}`, { field }))
    }
    for (const field of ['created', 'updated']) {
      const value = asText(data[field])
      if (value !== '' && Number.isNaN(Date.parse(value))) {
        problems.push(problem('BAD_DATE', `${field} 不是可解析的时间`, { field }))
      }
    }
  }
  return problems
}

export async function readRecord(vault, path, fallbackType) {
  const raw = await vault.readText(path)
  return normalizeRecord(path, parseDocument(raw), fallbackType)
}

/** Reads every record in one directory, newest update first. */
export async function listRecords(vault, dir, options = {}) {
  const { includeArchived = false, type, limit = 1000 } = options
  const files = await vault.listMarkdown(dir, limit)
  const records = []
  for (const file of files) {
    const name = file.split('/').pop()
    if (name.startsWith('_')) continue
    let record
    try {
      record = await readRecord(vault, file, type)
    } catch {
      continue
    }
    if (type && record.type && record.type !== type) continue
    if (!includeArchived && record.status !== 'active') continue
    records.push(record)
  }
  return records.sort((a, b) => String(b.updated).localeCompare(String(a.updated)))
}

/** Drops the body so list responses stay small. */
export function toListItem(record) {
  const { body, frontmatter, ...rest } = record
  return { ...rest, preview: oneLine(body, 220) }
}

function buildHeader(record, existingPath) {
  const now = nowIso()
  const id = asText(record.id) || slugifyTitle(record.title)
  const header = {
    id,
    type: record.type,
    title: asText(record.title) || id,
    tags: asList(record.tags),
    keywords: asList(record.keywords),
    status: RECORD_STATUS.includes(record.status) ? record.status : 'active',
    created: asText(record.created) || now,
    updated: now,
    summary: asText(record.summary) || oneLine(record.body, 160),
  }
  if (record.project) header.project = record.project
  if (record.facet) header.facet = record.facet
  if (record.source) header.source = record.source
  if (record.expires) header.expires = record.expires
  if (!existingPath) header.created = header.created || now
  return header
}

/**
 * Creates or updates one record file.
 * @param {object} input
 * @param {string} input.dir directory relative to the storage root
 * @param {object} input.record record fields, `body` included
 * @param {string} [input.path] existing path to overwrite
 * @param {boolean} [input.unique] when creating a new record, suffix the id instead of overwriting an existing file
 */
export async function writeRecord(vault, { dir, record, path: existingPath, unique = false }) {
  const type = asText(record.type)
  if (type === '') throw new VaultError('INVALID_RECORD', '记录缺少 type')
  const title = asText(record.title)
  if (title === '') throw new VaultError('INVALID_RECORD', '记录缺少标题')

  let previous
  if (existingPath) {
    try {
      previous = await readRecord(vault, existingPath, type)
    } catch {
      previous = undefined
    }
  }
  const baseId = previous?.id || asText(record.id) || slugifyTitle(title)
  let id = baseId
  let targetPath = existingPath || `${dir}/${id}.md`
  if (!existingPath && unique) {
    // A new record must never silently overwrite an unrelated record that
    // happens to share the same title/id (e.g. two "部署步骤" notes).
    let suffix = 1
    while (await vault.exists(`${dir}/${id}.md`)) {
      suffix += 1
      id = `${baseId}-${suffix}`
    }
    targetPath = `${dir}/${id}.md`
  }
  if (!targetPath.startsWith(`${dir}/`)) {
    throw new VaultError('INVALID_PATH', '记录路径不在所属库目录内')
  }
  const existing = previous
    ? {
        ...record,
        id,
        created: previous.created,
        summary: record.summary || previous.summary,
      }
    : { ...record, id }
  const header = buildHeader(existing, previous?.path)
  // Callers that evolve a record (capture counters, confidence, provenance) pass
  // the extra frontmatter in `record.extra`; identity and creation time stay owned
  // by this function.
  if (record.extra && typeof record.extra === 'object') {
    for (const [key, value] of Object.entries(record.extra)) {
      if (['id', 'type', 'created', 'updated'].includes(key)) continue
      if (value !== undefined) header[key] = value
    }
  }
  // Fields this call does not mention keep their stored value, so editing a body
  // never silently restores an archived record or drops project/expires/facet.
  if (previous) {
    for (const key of ['status', 'facet', 'expires', 'source', 'project']) {
      if (existing[key] === undefined && previous.frontmatter[key] !== undefined) {
        header[key] = previous.frontmatter[key]
      }
    }
    for (const [key, value] of Object.entries(previous.frontmatter)) {
      if (!(key in header)) header[key] = value
    }
  }
  const body = record.body === undefined ? previous?.body ?? '' : String(record.body ?? '')
  const content = stringifyDocument(header, body)
  await vault.writeText(targetPath, content)
  return normalizeRecord(targetPath, parseDocument(content), type)
}

/** Moves a record into the managed trash instead of deleting it outright. */
export async function deleteRecord(vault, path, { trash = true } = {}) {
  if (trash) return vault.toTrash(path)
  await vault.remove(path)
  return path
}

/** Sets the record status field; used by archive and expire actions. */
export async function setRecordStatus(vault, path, status, fallbackType) {
  const record = await readRecord(vault, path, fallbackType)
  if (!RECORD_STATUS.includes(status)) throw new VaultError('INVALID_STATUS', `未知状态：${status}`)
  const header = { ...record.frontmatter, status, updated: nowIso(), id: record.id }
  if (status === 'expired' && !header.expires) header.expires = nowIso()
  await vault.writeText(path, stringifyDocument(header, record.body))
  return normalizeRecord(path, parseDocument(await vault.readText(path)), fallbackType)
}

/** Renames a record file when its id changes (title edits keep the id stable). */
export async function ensureRecordPath(vault, dir, record) {
  const id = asText(record.id) || slugifyTitle(record.title)
  const target = `${dir}/${id}.md`
  if (record.path === target) return target
  if (!(await vault.exists(target))) return target
  throw new VaultError('ID_CONFLICT', `同名记录已存在：${id}`)
}

/** Health check over every managed Markdown file. */
export async function validateVault(vault) {
  const files = await vault.listMarkdown('', 4000)
  const damaged = []
  let total = 0
  for (const file of files) {
    if (file.startsWith('.trash/')) continue
    total += 1
    let raw
    try {
      raw = await vault.readText(file)
    } catch (error) {
      damaged.push({ path: file, problems: [problem('READ_ERROR', `读取失败：${error.message}`)] })
      continue
    }
    const parsed = parseDocument(raw)
    if (!parsed.hasFrontmatter && parsed.errors?.length === 0) {
      damaged.push({ path: file, problems: [problem('NO_FRONTMATTER', '缺少 frontmatter')] })
      continue
    }
    const problems = collectProblems(parsed.data, parsed)
    if (problems.length > 0) damaged.push({ path: file, problems })
  }
  return { total, damaged, ok: damaged.length === 0 }
}

/** Compact one-line citation used inside recall output. */
export function recordCitation(record) {
  const tags = record.tags.length > 0 ? ` · #${record.tags.join(' #')}` : ''
  return `${record.title}${tags} — ${truncate(record.summary, 120)}`
}
