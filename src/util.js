/** Small shared helpers: local timestamps, ids, slugs, and text trimming. */

function pad(value) {
  return String(value).padStart(2, '0')
}

/** Local ISO-8601 timestamp with the machine's offset, e.g. `2026-12-09T23:17:40+08:00`. */
export function nowIso(date = new Date()) {
  const offsetMinutes = -date.getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  )
}

/** `YYYY-MM-DD` in local time. */
export function todayStamp(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** `HH:MM:SS` in local time. */
export function timeStamp(date = new Date()) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** Filesystem- and URL-safe id derived from a title, with a timestamp fallback. */
export function slugifyTitle(title) {
  const base = String(title ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '')
  if (base !== '') return base.slice(0, 60)
  return `item-${Date.now().toString(36)}`
}

/** Truncates on a word/character boundary and appends an ellipsis. */
export function truncate(text, max) {
  const value = String(text ?? '')
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}

/** Collapses whitespace for one-line previews. */
export function oneLine(text, max = 160) {
  return truncate(
    String(text ?? '')
      .replace(/\s+/g, ' ')
      .trim(),
    max,
  )
}

/** Case-insensitive, locale-aware text normalization for matching. */
export function normalizeText(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
}

export function compareByUpdatedDesc(a, b) {
  return String(b.updated ?? '').localeCompare(String(a.updated ?? ''))
}
