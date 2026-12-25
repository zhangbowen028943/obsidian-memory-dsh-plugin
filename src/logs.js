/**
 * Operation log: one Markdown file per day under `logs/`, appended as an
 * ordinary list so a person can read it in Obsidian without this plugin.
 */

import { asText, parseDocument, stringifyDocument } from './frontmatter.js'
import { normalizeUiLanguage, pick } from './i18n.js'
import { nowIso, timeStamp, todayStamp } from './util.js'

const ACTION_LABEL = {
  zh: {
    read: '读取',
    write: '写入',
    delete: '删除',
    recall: '召回',
    inject: '调用',
    config: '配置',
    import: '导入',
    export: '导出',
    validate: '校验',
    capture: '自动记忆',
    evolve: '进化',
  },
  en: {
    read: 'Read',
    write: 'Write',
    delete: 'Delete',
    recall: 'Recall',
    inject: 'Inject',
    config: 'Config',
    import: 'Import',
    export: 'Export',
    validate: 'Validate',
    capture: 'Auto-capture',
    evolve: 'Evolution',
  },
}

export function logPathFor(stamp) {
  return `logs/${stamp}.md`
}

function logHeader(stamp, lang = 'zh') {
  return {
    type: 'operation-log',
    title: pick(lang, `操作日志 ${stamp}`, `Operation log ${stamp}`),
    created: `${stamp}T00:00:00${offsetOf(new Date())}`,
    updated: nowIso(),
    tags: ['dsh-memory', 'log'],
    keywords: [],
    summary: pick(lang, `DeepSeek Harness 记忆库在 ${stamp} 的操作记录`, `Operation log for the DeepSeek Harness memory vault on ${stamp}`),
  }
}

function offsetOf(date) {
  const offsetMinutes = -date.getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
}

/** Appends one entry. Failures are swallowed by callers: logging never blocks work. */
export async function appendLog(vault, entry) {
  if (!vault.configured) return
  const lang = normalizeUiLanguage(entry.language)
  const stamp = todayStamp()
  const relPath = logPathFor(stamp)
  const time = timeStamp()
  const labels = ACTION_LABEL[lang]
  const action = labels[entry.action] ?? entry.action ?? pick(lang, '操作', 'Operation')
  const parts = [`- ${time} · ${action}`]
  if (entry.library) parts.push(`· ${entry.library}`)
  if (entry.path) parts.push(`· ${entry.path}`)
  if (entry.detail) parts.push(`· ${entry.detail}`)
  if (entry.ok === false) parts.push(pick(lang, '· 失败', '· failed'))
  const line = parts.join(' ')

  let document
  try {
    const raw = await vault.readText(relPath)
    const parsed = parseDocument(raw)
    const fresh = logHeader(stamp, lang)
    document = {
      header: { ...parsed.data, title: fresh.title, summary: fresh.summary, updated: fresh.updated },
      body: parsed.body,
    }
  } catch (error) {
    if (!error || (error.code !== 'NOT_FOUND' && error.code !== 'NOT_INITIALIZED')) throw error
    document = { header: logHeader(stamp, lang), body: `# ${stamp}\n` }
  }
  const header = { ...document.header, updated: nowIso() }
  const body = `${document.body.replace(/\s+$/, '')}\n${line}\n`
  await vault.writeText(relPath, stringifyDocument(header, body))
}

/** Reads the most recent entries, newest first. */
export async function readLogs(vault, limit = 200) {
  const entries = await vault.listMarkdown('logs')
  const files = entries.sort().reverse().slice(0, 30)
  const lines = []
  for (const file of files) {
    let raw
    try {
      raw = await vault.readText(file)
    } catch {
      continue
    }
    const { body, data } = parseDocument(raw)
    const day = asText(data.created).slice(0, 10) || file.replace(/^logs\//, '').replace(/\.md$/, '')
    for (const line of body.split('\n')) {
      if (!line.startsWith('- ')) continue
      lines.push({ day, line: line.slice(2).trim() })
      if (lines.length >= limit) return lines
    }
  }
  return lines
}
