/**
 * User-profile library (global).
 *
 * Records describe how the person thinks and wants to be worked with — not
 * project facts and not process history. The library is unique per vault and is
 * shared by every project; switching projects never clears it.
 */

import { asText } from './frontmatter.js'
import { pick } from './i18n.js'
import { listRecords, readRecord, toListItem, writeRecord, deleteRecord, setRecordStatus } from './records.js'
import { nowIso, truncate } from './util.js'
import { VaultError } from './vault.js'

export const PROFILE_DIR = 'user-profile'
export const PROFILE_TYPE = 'user-profile'

/** Facets offered by the panel; free-form values are still accepted. */
export const PROFILE_FACETS = [
  { id: 'thinking', label: '思考习惯', en: 'Thinking habits' },
  { id: 'code-style', label: '代码风格', en: 'Code style' },
  { id: 'pacing', label: '学习节奏', en: 'Learning pace' },
  { id: 'taboo', label: '忌讳与边界', en: 'Boundaries' },
  { id: 'doc-format', label: '文档格式偏好', en: 'Document formatting' },
  { id: 'strength', label: '擅长方向', en: 'Strengths' },
  { id: 'weakness', label: '薄弱方向', en: 'Weak areas' },
  { id: 'communication', label: '沟通偏好', en: 'Communication' },
  { id: 'output', label: '输出形式偏好', en: 'Output format' },
  { id: 'preference', label: '自动识别的偏好', en: 'Learned preferences' },
]

export function facetLabel(id, lang = 'zh') {
  const facet = PROFILE_FACETS.find((item) => item.id === id)
  return facet ? pick(lang, facet.label, facet.en) : ''
}

export async function listProfile(vault, options = {}) {
  const records = await listRecords(vault, PROFILE_DIR, { type: PROFILE_TYPE, ...options })
  return records.map(toListItem)
}

export async function readProfileRecord(vault, path) {
  return readRecord(vault, path, PROFILE_TYPE)
}

export async function saveProfileRecord(vault, record) {
  return writeRecord(vault, {
    dir: PROFILE_DIR,
    path: record.path,
    unique: !record.path,
    record: { ...record, type: PROFILE_TYPE },
  })
}

export async function deleteProfileRecord(vault, path) {
  const record = await readProfileRecord(vault, path)
  if (!record) return path
  return deleteRecord(vault, path)
}

export async function setProfileRecordStatus(vault, path, status) {
  return setRecordStatus(vault, path, status, PROFILE_TYPE)
}

/**
 * Builds the light profile text injected into every system prompt.
 * It is intentionally a compact digest, not the full library.
 */
export function buildProfilePrompt(records, budget, lang = 'zh') {
  const active = records.filter((record) => record.status === 'active')
  if (active.length === 0) return ''
  const tr = (zh, en) => pick(lang, zh, en)
  const lines = []
  let used = 0
  for (const record of active) {
    const label = facetLabel(record.facet, lang)
    const facet = label ? tr(`（${label}）`, ` (${label})`) : ''
    const text = record.summary || record.preview || ''
    const line = tr(
      `- ${record.title}${facet}：${truncate(text, 180)}`,
      `- ${record.title}${facet}: ${truncate(text, 180)}`,
    )
    if (used + line.length > budget) break
    used += line.length
    lines.push(line)
  }
  if (lines.length === 0) return ''
  return [
    tr('## 用户画像（全局，来自本地 Obsidian 库）', '## User profile (global, from the local Obsidian vault)'),
    tr(
      '**先读用户画像**：在进入任何项目或开始任何任务前，先参照下面的偏好、习惯与边界，再结合当前任务工作。',
      '**Read the user profile first**: before entering any project or starting any task, align with the preferences, habits, and boundaries below, then work on the current task.',
    ),
    tr(
      '以下条目描述这位使用者偏好被怎样配合，用于对齐表达方式与工作习惯；它们不是项目资料，也不代表本次任务的要求。',
      'These entries describe how this person prefers to be worked with, for aligning tone and working habits; they are not project material and do not override the current task.',
    ),
    ...lines,
    tr(
      '（画像更新需要使用者确认；不要自行改写画像内容。）',
      '(Profile updates require user confirmation; do not rewrite profile entries yourself.)',
    ),
  ].join('\n')
}

/** Reads the library and returns the text to inject, honoring the toggle. */
export async function profilePromptText(vault, { enabled, budget, lang = 'zh' }) {
  if (!enabled) return ''
  const records = await listProfile(vault)
  return buildProfilePrompt(records, budget, lang)
}

/** Exports the whole profile library as one JSON document. */
export async function exportProfile(vault) {
  const records = await listRecords(vault, PROFILE_DIR, { type: PROFILE_TYPE, includeArchived: true })
  return {
    format: 'dsh-obsidian-memory/profile',
    version: 1,
    exportedAt: nowIso(),
    records: records.map((record) => ({
      id: record.id,
      title: record.title,
      facet: record.facet,
      tags: record.tags,
      keywords: record.keywords,
      status: record.status,
      created: record.created,
      summary: record.summary,
      body: record.body,
    })),
  }
}

/** Imports profile records; every imported record keeps a readable original id. */
export async function importProfile(vault, bundle) {
  if (!bundle || bundle.format !== 'dsh-obsidian-memory/profile') {
    throw new VaultError('INVALID_IMPORT', '不是本插件导出的画像文件')
  }
  let count = 0
  for (const item of bundle.records ?? []) {
    if (!item || !asText(item.title)) continue
    await writeRecord(vault, {
      dir: PROFILE_DIR,
      record: {
        ...item,
        type: PROFILE_TYPE,
        created: item.created || nowIso(),
      },
    })
    count += 1
  }
  return { count }
}
