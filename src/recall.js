/**
 * Recall dispatcher.
 *
 * One place decides which of the three libraries answers a request, and keeps
 * the three answers in separate, labelled sections. Results are never blended
 * into one undifferentiated block, and a library that is switched off is never
 * read.
 */

import { buildVectorScores, embeddingConfigured } from './embeddings.js'
import { pick, uiLanguage } from './i18n.js'
import { listProfile } from './profile.js'
import { loadKnowledgeAcrossProjects, loadKnowledgeRecords } from './knowledge.js'
import { loadMemoryAcrossProjects, loadMemoryRecords } from './memory.js'
import { searchRecords } from './search.js'
import { truncate } from './util.js'

export const LIBRARIES = ['profile', 'knowledge', 'memory']

export const LIBRARY_LABELS = {
  profile: '用户画像',
  knowledge: '项目知识库',
  memory: '项目记忆库',
}

export const LIBRARY_LABELS_EN = {
  profile: 'User Profile',
  knowledge: 'Project Knowledge',
  memory: 'Project Memory',
}

export function libraryLabels(lang = 'zh') {
  return lang === 'en' ? LIBRARY_LABELS_EN : LIBRARY_LABELS
}

/**
 * Signals per library. A strong signal is a distinctive phrase that names the
 * library's job; a weak one is generic wording that also appears in other kinds
 * of questions ("怎么", "记录"), so it must not outweigh a strong signal.
 */
const INTENT_SIGNALS = {
  memory: [
    { term: '之前', weight: 3 },
    { term: '上次', weight: 3 },
    { term: '上一个会话', weight: 3 },
    { term: '上个会话', weight: 3 },
    { term: '当时', weight: 2 },
    { term: '回顾', weight: 3 },
    { term: '复盘', weight: 3 },
    { term: '为什么这么', weight: 3 },
    { term: '为什么这样', weight: 3 },
    { term: '延续', weight: 3 },
    { term: '未完成', weight: 3 },
    { term: '踩坑', weight: 3 },
    { term: '做过', weight: 3 },
    { term: '历史', weight: 2 },
    { term: '后来', weight: 2 },
    { term: '昨天', weight: 2 },
    { term: '进展', weight: 1 },
    { term: '决策', weight: 2 },
    { term: '过程', weight: 1 },
    { term: '记录', weight: 1 },
    // English signals
    { term: 'previously', weight: 3 },
    { term: 'last time', weight: 3 },
    { term: 'earlier session', weight: 3 },
    { term: 'recap', weight: 3 },
    { term: 'postmortem', weight: 3 },
    { term: 'history', weight: 2 },
    { term: 'what did we', weight: 3 },
    { term: 'what did i', weight: 3 },
    { term: 'decision', weight: 2 },
    { term: 'decided', weight: 2 },
    { term: 'unfinished', weight: 3 },
    { term: 'progress', weight: 1 },
    { term: 'earlier', weight: 2 },
  ],
  knowledge: [
    { term: '规范', weight: 3 },
    { term: '标准', weight: 3 },
    { term: '参考', weight: 3 },
    { term: '资料', weight: 3 },
    { term: '文档', weight: 3 },
    { term: '技能', weight: 3 },
    { term: '知识点', weight: 3 },
    { term: '规则', weight: 3 },
    { term: '模板', weight: 3 },
    { term: '用法', weight: 2 },
    { term: '配置', weight: 2 },
    { term: '命令', weight: 2 },
    { term: '接口', weight: 2 },
    { term: '方案', weight: 2 },
    { term: '方法', weight: 2 },
    { term: '学习', weight: 2 },
    { term: 'api', weight: 2 },
    { term: 'how to', weight: 2 },
    { term: 'reference', weight: 3 },
    { term: 'spec', weight: 3 },
    // English signals
    { term: 'convention', weight: 3 },
    { term: 'standard', weight: 3 },
    { term: 'guide', weight: 3 },
    { term: 'template', weight: 3 },
    { term: 'command', weight: 2 },
    { term: 'rules', weight: 3 },
    { term: 'best practice', weight: 3 },
    { term: 'documentation', weight: 3 },
    // Generic interrogatives: they say "question", not "reference material".
    { term: '怎么', weight: 1 },
    { term: '如何', weight: 1 },
  ],
  profile: [
    { term: '画像', weight: 4 },
    { term: '我擅长', weight: 3 },
    { term: '我不擅长', weight: 3 },
    { term: '我讨厌', weight: 3 },
    { term: '我的风格', weight: 3 },
    { term: '忌讳', weight: 3 },
    { term: '适配我', weight: 4 },
    { term: '了解我', weight: 4 },
    { term: '按我的', weight: 3 },
    { term: '输出形式', weight: 3 },
    { term: '学习节奏', weight: 3 },
    { term: '偏好', weight: 2 },
    { term: '习惯', weight: 2 },
    { term: '沟通', weight: 2 },
    { term: '表达方式', weight: 2 },
    // English signals
    { term: 'about me', weight: 4 },
    { term: 'my style', weight: 3 },
    { term: 'my preference', weight: 4 },
    { term: 'my preferences', weight: 4 },
    { term: 'my habit', weight: 3 },
    { term: 'my habits', weight: 3 },
    { term: 'communication style', weight: 3 },
    { term: 'my strength', weight: 3 },
    { term: 'my weakness', weight: 3 },
    { term: 'how i work', weight: 4 },
  ],
}

/** Classifies a request into one library, or `all` when no signal exists. */
export function classifyIntent(query, lang = 'zh') {
  const text = String(query ?? '').toLowerCase()
  const labels = libraryLabels(lang)
  const scores = { profile: 0, knowledge: 0, memory: 0 }
  const matched = { profile: [], knowledge: [], memory: [] }
  for (const library of LIBRARIES) {
    for (const signal of INTENT_SIGNALS[library]) {
      if (text.includes(signal.term)) {
        scores[library] += signal.weight
        matched[library].push(signal.term)
      }
    }
  }
  const ranked = LIBRARIES.map((library) => ({ library, score: scores[library] })).sort((a, b) => b.score - a.score)
  const top = ranked[0]
  const total = scores.profile + scores.knowledge + scores.memory
  if (top.score === 0) {
    return {
      library: 'all',
      confidence: 0,
      reason: pick(
        lang,
        '未识别到明确意图，已按库分别召回，请按需取用，不要混合成一份资料。',
        'No clear intent was detected, so each library was recalled separately; use what is relevant and do not merge them into one document.',
      ),
      matched,
      scores,
    }
  }
  const tie = ranked[1].score === top.score
  return {
    library: tie ? 'all' : top.library,
    confidence: Number((top.score / Math.max(1, total)).toFixed(2)),
    reason: tie
      ? pick(
          lang,
          '命中多个库的信号，已按库分别召回。',
          'Signals matched multiple libraries, so each was recalled separately.',
        )
      : pick(
          lang,
          `命中「${labels[top.library]}」信号：${matched[top.library].slice(0, 4).join('、')}`,
          `Matched "${labels[top.library]}" signals: ${matched[top.library].slice(0, 4).join(', ')}`,
        ),
    matched,
    scores,
  }
}

function toResult(record, extra = {}) {
  return {
    id: record.id,
    path: record.path,
    title: record.title,
    summary: truncate(record.summary || record.preview || '', 220),
    tags: record.tags ?? [],
    keywords: record.keywords ?? [],
    status: record.status,
    updated: record.updated,
    ...extra,
  }
}

/**
 * Recalls from the requested libraries.
 * @param {object} input
 * @param {import('./vault.js').Vault} input.vault
 * @param {string} input.query
 * @param {'auto'|'profile'|'knowledge'|'memory'|'all'} [input.library]
 * @param {object} input.settings
 * @param {{id:string,title:string}|undefined} input.project
 * @param {number} [input.limit]
 */
export async function recall({ vault, query, library = 'auto', settings, project, limit, libraries, minScore }) {
  const lang = uiLanguage(settings)
  const labels = libraryLabels(lang)
  const intent = library === 'auto' ? classifyIntent(query, lang) : forcedIntent(library, lang)
  const allowed = Array.isArray(libraries) && libraries.length > 0
    ? LIBRARIES.filter((name) => libraries.includes(name))
    : LIBRARIES
  const wanted =
    intent.library === 'all' ? allowed.filter((name) => LIBRARIES.includes(name)) : [intent.library].filter((name) => allowed.includes(name))
  const max = limit ?? settings.maxResults
  const enabled = (name) => Boolean(settings.recall?.[name])
  const embedding = {
    enabled: Boolean(settings.embeddingEnabled),
    configured: embeddingConfigured(settings),
    used: false,
    error: '',
  }
  const weightedSearchOptions = async (records) => {
    const options = { limit: max, semantic: settings.semanticMatch }
    if (typeof minScore === 'number' && Number.isFinite(minScore)) options.minScore = minScore
    if (query.trim() === '' || records.length === 0 || !embedding.configured || embedding.error !== '') return options
    const result = await buildVectorScores({ vault, settings, query, records })
    if (result.used) {
      embedding.used = true
      options.vectorScores = result.scores
      options.vectorWeight = settings.embeddingWeight
    }
    if (result.error) embedding.error = result.error
    return options
  }
  const groups = []

  if (wanted.includes('profile') && enabled('profile')) {
    const records = await listProfile(vault)
    const results = query.trim() === ''
      ? records.slice(0, max).map((record) => toResult(record))
      : searchRecords(records, query, await weightedSearchOptions(records))
    groups.push({
      library: 'profile',
      label: labels.profile,
      global: true,
      enabled: true,
      results,
    })
  } else if (wanted.includes('profile')) {
    groups.push({
      library: 'profile',
      label: labels.profile,
      global: true,
      enabled: false,
      results: [],
      skipped: pick(lang, '该库的召回已关闭', 'Recall is disabled for this library'),
      skippedCode: 'off',
    })
  }

  for (const name of ['knowledge', 'memory']) {
    if (!wanted.includes(name)) continue
    if (!enabled(name)) {
      groups.push({
        library: name,
        label: labels[name],
        enabled: false,
        results: [],
        skipped: pick(lang, '该库的召回已关闭', 'Recall is disabled for this library'),
        skippedCode: 'off',
      })
      continue
    }
    if (!project && !settings.crossProjectSearch) {
      groups.push({
        library: name,
        label: labels[name],
        enabled: true,
        results: [],
        skipped: pick(lang, '尚未选择项目', 'No project selected'),
        skippedCode: 'no-project',
      })
      continue
    }
    const records = await loadForLibrary(name, vault, project, Boolean(settings.crossProjectSearch))
    const results = query.trim() === ''
      ? records.slice(0, max).map((record) => toResult(record))
      : searchRecords(records, query, await weightedSearchOptions(records))
    groups.push({
      library: name,
      label: labels[name],
      project: project ? { id: project.id, title: project.title } : null,
      enabled: true,
      crossProject: Boolean(settings.crossProjectSearch),
      results,
    })
  }

  const total = groups.reduce((sum, group) => sum + group.results.length, 0)
  return {
    intent,
    query,
    project: project ? { id: project.id, title: project.title } : null,
    groups,
    total,
    embedding,
    text: buildRecallText({ query, intent, groups, project, lang }),
  }
}

function forcedIntent(library, lang = 'zh') {
  const labels = libraryLabels(lang)
  if (!['profile', 'knowledge', 'memory', 'all'].includes(library)) {
    return { ...classifyIntent('', lang), library: 'all', reason: pick(lang, `未知的库：${library}`, `Unknown library: ${library}`) }
  }
  return {
    library,
    confidence: 1,
    reason: pick(
      lang,
      `已按调用方指定强制只召「${library === 'all' ? '三个库（分别列出）' : labels[library]}」。`,
      `Forced by the caller to recall only "${library === 'all' ? 'all three libraries (listed separately)' : labels[library]}".`,
    ),
    matched: {},
    scores: {},
  }
}

async function loadForLibrary(name, vault, project, crossProject) {
  const loadOwn = name === 'knowledge' ? loadKnowledgeRecords : loadMemoryRecords
  const loadEvery = name === 'knowledge' ? loadKnowledgeAcrossProjects : loadMemoryAcrossProjects
  if (!project) return crossProject ? loadEvery(vault) : []
  const own = (await loadOwn(vault, project.id)).map((record) => ({
    ...record,
    projectId: project.id,
    projectTitle: project.title,
  }))
  if (!crossProject) return own
  const every = await loadEvery(vault)
  return [...own, ...every.filter((record) => record.projectId !== project.id)]
}

/** Renders the recall groups as one injectable Markdown block. */
export function buildRecallText({ query, intent, groups, project, lang = 'zh' }) {
  const tr = (zh, en) => pick(lang, zh, en)
  const lines = []
  lines.push(tr('# 本地记忆召回结果（Obsidian 三库）', '# Local memory recall (three Obsidian libraries)'))
  if (query) lines.push(tr(`检索问题：${query}`, `Question: ${query}`))
  lines.push(
    tr(
      `选择的库：${groups.map((group) => group.label).join('、') || '无'}（${intent.reason}）`,
      `Libraries: ${groups.map((group) => group.label).join(', ') || 'none'} (${intent.reason})`,
    ),
  )
  if (project) lines.push(tr(`当前项目：${project.title}（${project.id}）`, `Current project: ${project.title} (${project.id})`))
  lines.push(
    '',
    tr(
      '使用规则：三个库职责不同，请按段落来源取用，不要把它们混成一份资料；引用时带上文件路径。',
      'Usage: the three libraries have distinct roles; take what fits from each section and do not merge them into one document. Include file paths when citing.',
    ),
    '',
  )

  for (const group of groups) {
    lines.push(`## ${group.label}`)
    if (!group.enabled) {
      lines.push(
        `(${tr(`已关闭召回：${group.skipped ?? '该库召回开关为关闭'}`, `recall disabled: ${group.skipped ?? 'this library is switched off'}`)})`,
        '',
      )
      continue
    }
    if (group.skipped) {
      lines.push(`(${tr(`未召回：${group.skipped}`, `not recalled: ${group.skipped}`)})`, '')
      continue
    }
    if (group.results.length === 0) {
      lines.push(tr('（没有匹配记录）', '(no matching records)'), '')
      continue
    }
    for (const result of group.results) {
      const source = result.projectTitle ? `${result.projectTitle} · ${result.path}` : result.path
      lines.push(`- **${result.title}** — ${result.summary}`)
      const meta = []
      if (result.updated) meta.push(tr(`更新于 ${result.updated}`, `updated ${result.updated}`))
      if (result.score !== undefined) meta.push(tr(`相关度 ${result.score}`, `relevance ${result.score}`))
      lines.push(`  - ${tr('来源：', 'Source: ')}\`${source}\`${meta.length > 0 ? ` · ${meta.join(' · ')}` : ''}`)
    }
    lines.push('')
  }
  return lines.join('\n').trim()
}
