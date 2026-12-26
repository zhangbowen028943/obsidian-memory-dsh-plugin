/**
 * Minimal, dependency-free Markdown + YAML frontmatter codec.
 *
 * The subset is deliberately small: `key: scalar` pairs and string lists in
 * block or inline form, which is exactly what an Obsidian property block needs.
 * Anything more exotic is preserved verbatim inside the body instead of being
 * re-serialized, so this plugin never destroys a file it cannot fully read.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/
const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/
const SAFE_PLAIN = /^[\p{L}\p{N}._/()+][\p{L}\p{N} ._/()+~-]*$/u

function unquoteDouble(raw) {
  const inner = raw.slice(1, -1)
  let out = ''
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]
    if (ch !== '\\') {
      out += ch
      continue
    }
    const next = inner[i + 1]
    if (next === undefined) {
      out += '\\'
      break
    }
    i += 1
    if (next === 'n') out += '\n'
    else if (next === 't') out += '\t'
    else if (next === 'r') out += '\r'
    else if (next === '"') out += '"'
    else if (next === '\\') out += '\\'
    else out += next
  }
  return out
}

function parseScalar(raw) {
  const text = raw.trim()
  if (text === '') return ''
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) return unquoteDouble(text)
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replace(/''/g, "'")
  if (text.startsWith('[') && text.endsWith(']')) {
    const inner = text.slice(1, -1).trim()
    if (inner === '') return []
    return splitInlineList(inner).map((item) => parseScalar(item))
  }
  if (text === 'true') return true
  if (text === 'false') return false
  if (text === 'null' || text === '~') return null
  if (NUMBER.test(text)) return Number(text)
  return text
}

/** Splits `a, "b, c", d` on top-level commas only. */
function splitInlineList(text) {
  const parts = []
  let current = ''
  let quote = ''
  for (const ch of text) {
    if (quote) {
      current += ch
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === ',') {
      parts.push(current)
      current = ''
      continue
    }
    current += ch
  }
  parts.push(current)
  return parts.map((part) => part.trim()).filter((part) => part !== '')
}

/** Parses the lines between the two `---` markers. */
export function parseFrontmatter(lines) {
  const data = {}
  const errors = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) {
      index += 1
      continue
    }
    if (/^\s/.test(line)) {
      errors.push({
        code: 'FRONTMATTER_INDENTATION',
        line: index + 2,
        message: `line ${index + 2}: unexpected indentation`,
      })
      index += 1
      continue
    }
    const match = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line)
    if (!match) {
      errors.push({
        code: 'FRONTMATTER_SYNTAX',
        line: index + 2,
        message: `line ${index + 2}: expected "key: value"`,
      })
      index += 1
      continue
    }
    const key = match[1]
    const rawValue = match[2]
    if (rawValue.trim() === '') {
      const items = []
      let cursor = index + 1
      while (cursor < lines.length) {
        const next = lines[cursor]
        if (next.trim() === '') {
          cursor += 1
          continue
        }
        const item = /^\s*-\s+(.*)$/.exec(next) || /^\s*-\s*$/.exec(next)
        if (!item) break
        items.push(item[1] === undefined ? '' : parseScalar(item[1]))
        cursor += 1
      }
      if (items.length > 0) {
        data[key] = items
        index = cursor
        continue
      }
      data[key] = ''
      index += 1
      continue
    }
    data[key] = parseScalar(rawValue)
    index += 1
  }
  return { data, errors }
}

/**
 * Parses one Markdown document.
 * @returns {{ data: Record<string, unknown>, body: string, hasFrontmatter: boolean, errors: string[] }}
 */
export function parseDocument(text) {
  const normalized = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  if (lines.length === 0 || lines[0].trim() !== '---') {
    return { data: {}, body: normalized, hasFrontmatter: false, errors: [] }
  }
  let end = -1
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') {
      end = i
      break
    }
  }
  if (end === -1) {
    return {
      data: {},
      body: normalized,
      hasFrontmatter: false,
      errors: [{ code: 'UNCLOSED_FRONTMATTER', message: 'frontmatter 未闭合：缺少结束的 ---' }],
    }
  }
  const { data, errors } = parseFrontmatter(lines.slice(1, end))
  const body = lines
    .slice(end + 1)
    .join('\n')
    .replace(/^\n+/, '')
  return { data, body, hasFrontmatter: true, errors }
}

function needsQuotes(value) {
  if (value === '') return true
  if (!SAFE_PLAIN.test(value)) return true
  if (ISO_DATE.test(value)) return false
  if (value.startsWith('- ')) return true
  if (value.includes(': ') || value.includes(' #')) return true
  if (value === 'true' || value === 'false' || value === 'null' || value === '~') return true
  if (NUMBER.test(value)) return true
  return false
}

function serializeScalar(value) {
  if (value === null || value === undefined) return '""'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '""'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  const text = String(value)
  if (!needsQuotes(text)) return text
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`
}

const KEY_ORDER = [
  'id',
  'type',
  'title',
  'project',
  'facet',
  'tags',
  'keywords',
  'status',
  'expires',
  'created',
  'updated',
  'source',
  'summary',
]

/** Serializes one document; keys are emitted in a stable, readable order. */
export function stringifyDocument(data, body) {
  const keys = Object.keys(data).filter((key) => data[key] !== undefined)
  const ordered = [
    ...KEY_ORDER.filter((key) => keys.includes(key)),
    ...keys.filter((key) => !KEY_ORDER.includes(key)).sort(),
  ]
  const lines = ['---']
  for (const key of ordered) {
    const value = data[key]
    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`${key}: []`)
        continue
      }
      lines.push(`${key}:`)
      for (const item of value) lines.push(`  - ${serializeScalar(item)}`)
      continue
    }
    lines.push(`${key}: ${serializeScalar(value)}`)
  }
  lines.push('---', '')
  const cleanBody = String(body ?? '').replace(/\r\n?/g, '\n').replace(/^\n+/, '').replace(/\s+$/, '')
  return `${lines.join('\n')}${cleanBody === '' ? '' : `\n${cleanBody}\n`}`
}

/** Coerces a frontmatter value to a trimmed string. */
export function asText(value) {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.map((item) => asText(item)).filter(Boolean).join(', ')
  return String(value).trim()
}

/** Coerces a frontmatter value to a list of non-empty trimmed strings. */
export function asList(value) {
  if (value === null || value === undefined || value === '') return []
  if (Array.isArray(value)) return value.map((item) => asText(item)).filter(Boolean)
  return String(value)
    .split(/[,，;；\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
}
