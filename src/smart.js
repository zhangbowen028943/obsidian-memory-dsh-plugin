/**
 * Smart evolution: optional model-assisted extraction.
 *
 * The plugin itself never calls a model for its deterministic path; this module
 * supplies the prompts and strict JSON parsing used when the person enables
 * `smartEvolution`. Every call is best-effort: a missing model, transport error,
 * timeout, or malformed JSON returns null and the caller keeps the extractive
 * result. Model output can only create knowledge *candidates* (never active
 * knowledge) and explicit profile preferences.
 */

import { asList, asText } from './frontmatter.js'
import { pick } from './i18n.js'
import { oneLine, truncate } from './util.js'

const FACETS = new Set([
  'thinking',
  'code-style',
  'pacing',
  'taboo',
  'doc-format',
  'strength',
  'weakness',
  'communication',
  'output',
  'preference',
])

export const SMART_SYSTEM_PROMPT = `你是本地 Obsidian 记忆库的“整理与反思”助手。你会看到一轮对话或一组历史记忆。
请只提炼有依据的内容，绝不编造。规则：
1. profile 只记录“使用者本人明确说出”的稳定偏好、习惯、忌讳、表达或输出偏好；助手自己的猜测、工具输出、临时任务要求都不算。没有就返回空数组。每条必须给出 facet，取值：thinking、code-style、pacing、taboo、doc-format、strength、weakness、communication、output、preference。
2. knowledge 只记录可复用的静态知识：规范、方法、命令模板、配置要点、踩坑后的通用结论。不要把“我做了什么”的过程日志当知识。大多数对话应为空数组。
3. 不要输出密码、令牌等敏感信息。
4. 只输出一个 JSON 对象，不要 Markdown 代码块，不要解释。所有可读文本使用简体中文。`

export const SMART_SYSTEM_PROMPT_EN = `You are the "organize and reflect" assistant for a local Obsidian memory vault. You will see one conversation turn or a set of past memories.
Extract only what the material supports; never invent. Rules:
1. profile records only stable preferences, habits, boundaries, or communication/output preferences that the user themselves explicitly stated. Do not record the assistant's guesses, tool output, or temporary task requirements. Return an empty array when none. Each item must include a facet from: thinking, code-style, pacing, taboo, doc-format, strength, weakness, communication, output, preference.
2. knowledge records only reusable static knowledge: conventions, methods, command templates, configuration facts, and general lessons from mistakes. Do not treat "what I did" process logs as knowledge. Most turns should return an empty array.
3. Never output passwords, tokens, or other secrets.
4. Output exactly one JSON object; no Markdown code fences and no commentary. Write all human-readable fields in English.`

/** Returns the system prompt in the active interface language. */
export function smartSystemPrompt(lang = 'zh') {
  return pick(lang, SMART_SYSTEM_PROMPT, SMART_SYSTEM_PROMPT_EN)
}

export const PROFILE_SYNTHESIS_SYSTEM_PROMPT = `你是本地 Obsidian 记忆库的“用户画像总结”助手。你会看到多个工作区的资料与已有画像。
目标：只总结这位使用者本人的稳定特征（目标、偏好、习惯、边界、沟通/输出偏好、擅长/薄弱、工作节奏），用于以后更好地配合这位使用者。
最重要的区分：
- 过程记忆中的「用户原话」才是使用者本人说的话；记忆标题/摘要、助手回复、知识库内容都可能由助手生成，只能作为理解背景，不能直接当作使用者的性格、能力或偏好证据。
- 绝对不要把助手、模型或插件自己的代码风格、架构决策、工程流程、自检清单、测试方法、交付习惯当作用户画像。如果某条证据只说明“助手做了什么”，不要输出该条。
- 只保留跨任务或多次出现的稳定倾向；一次性任务指令、项目专有事实、临时上下文不写进画像。
其余规则：
1. 可总结：思考习惯、代码风格、学习节奏、忌讳与边界、文档格式偏好、擅长方向、薄弱方向、沟通偏好、输出形式偏好、长期偏好。
2. 每条必须给出 facet（thinking、code-style、pacing、taboo、doc-format、strength、weakness、communication、output、preference）、title（简短标题）、summary（1–2 句描述）、evidence（依据的用户原话/记录与推断理由，不要编造）。
3. 优先复用已有画像：若是对已有条目的补充或修正，把 existing 设为已有标题；否则不要填 existing。不要重复已有条目。
4. 不要输出密码、令牌、密钥等敏感信息。
5. 最多输出 12 条；只输出一个 JSON 对象，不要 Markdown 代码块或解释；所有可读文本使用简体中文。`

export const PROFILE_SYNTHESIS_SYSTEM_PROMPT_EN = `You are the "user profile synthesis" assistant for a local Obsidian memory vault. You will see material from multiple workspaces and the existing profile.
Goal: summarize only stable traits of the human user (goals, preferences, habits, boundaries, communication/output preferences, strengths/weak areas, working pace), so future work fits them better.
The critical distinction:
- "User text" inside process memories is what the user actually said. Memory titles/summaries, assistant replies, and knowledge entries may be assistant-generated; treat them only as background, never as direct evidence of the user's personality, abilities, or preferences.
- Never turn the assistant's/model's/plugin's own code style, architecture decisions, engineering workflow, self-check lists, testing methods, or delivery habits into user profile entries. If an item only shows "what the assistant did", do not output it.
- Keep only cross-task or repeated stable tendencies; one-off task instructions, project-specific facts, and temporary context do not belong in the profile.
Other rules:
1. You may summarize: thinking habits, code style, learning pace, boundaries/taboos, document-format preferences, strengths, weak areas, communication preferences, output-format preferences, and long-term preferences.
2. Every entry must include facet (thinking, code-style, pacing, taboo, doc-format, strength, weakness, communication, output, preference), title (short title), summary (1–2 sentences), and evidence (the user text/records and reasoning behind it; do not fabricate).
3. Prefer existing entries: when refining or extending an existing entry, set existing to its title; otherwise leave existing out. Do not duplicate existing entries.
4. Never output passwords, tokens, keys, or other secrets.
5. Output at most 12 entries; output exactly one JSON object, no Markdown fences or commentary; write all human-readable fields in English.`

/** Returns the profile-synthesis system prompt in the active language. */
export function profileSynthesisSystemPrompt(lang = 'zh') {
  return pick(lang, PROFILE_SYNTHESIS_SYSTEM_PROMPT, PROFILE_SYNTHESIS_SYSTEM_PROMPT_EN)
}

const TURN_SCHEMA = `{
  "title": "不超过 40 字的记忆标题",
  "summary": "不超过 180 字的过程摘要（做了什么、为什么、结果）",
  "tags": ["最多 5 个短标签"],
  "keywords": ["最多 6 个检索关键词"],
  "profile": [{ "facet": "communication", "text": "使用者明确说出的偏好" }],
  "knowledge": [{ "title": "知识标题", "summary": "一句话摘要", "body": "可直接复用的 Markdown 正文" }]
}`

const TURN_SCHEMA_EN = `{
  "title": "Memory title, at most 40 characters",
  "summary": "Process summary of at most 180 characters (what was done, why, result)",
  "tags": ["up to 5 short tags"],
  "keywords": ["up to 6 retrieval keywords"],
  "profile": [{ "facet": "communication", "text": "a preference explicitly stated by the user" }],
  "knowledge": [{ "title": "Knowledge title", "summary": "One-sentence summary", "body": "Reusable Markdown body" }]
}`

/** Extracts the first JSON object in model output, tolerating code fences. */
export function extractJsonObject(text) {
  const source = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/```(?:json)?/gi, '')
    .trim()
  const start = source.indexOf('{')
  const end = source.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(source.slice(start, end + 1))
  } catch {
    return null
  }
}

/** Normalizes untrusted model JSON into the shape the service applies. */
export function normalizeSmartResult(raw, { maxProfile = 4 } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const profile = []
  if (Array.isArray(raw.profile)) {
    for (const item of raw.profile.slice(0, maxProfile)) {
      const object = typeof item === 'string' ? { text: item } : item
      if (!object || typeof object !== 'object') continue
      const text = asText(object.text ?? object.preference ?? object.summary ?? object.description).trim()
      if (text.length < 4 || text.length > 220) continue
      const facet = asText(object.facet)
      const normalized = {
        facet: FACETS.has(facet) ? facet : 'preference',
        text,
      }
      const title = truncate(oneLine(object.title ?? '', 80), 80)
      if (title !== '') normalized.title = title
      const evidence = truncate(oneLine(object.evidence ?? '', 240), 240)
      if (evidence !== '') normalized.evidence = evidence
      const existing = truncate(oneLine(object.existing ?? object.existingTitle ?? '', 80), 80)
      if (existing !== '') normalized.existing = existing
      if (!profile.some((entry) => entry.text === normalized.text)) profile.push(normalized)
    }
  }
  const knowledge = []
  if (Array.isArray(raw.knowledge)) {
    for (const item of raw.knowledge.slice(0, 3)) {
      if (!item || typeof item !== 'object') continue
      const title = truncate(asText(item.title).replace(/\s+/g, ' '), 80)
      if (title === '') continue
      knowledge.push({
        title,
        summary: oneLine(item.summary, 220),
        body: truncate(asText(item.body), 4000),
        tags: asList(item.tags).slice(0, 6),
        keywords: asList(item.keywords).slice(0, 8),
      })
    }
  }
  return {
    title: truncate(oneLine(raw.title, 120), 60),
    summary: truncate(oneLine(raw.summary, 400), 300),
    tags: asList(raw.tags).slice(0, 6),
    keywords: asList(raw.keywords).slice(0, 8),
    profile,
    knowledge,
  }
}

/** Parses a full turn-extraction response. Returns null on malformed output. */
export function parseSmartResult(text, options) {
  return normalizeSmartResult(extractJsonObject(text), options)
}

/** Prompt for synthesizing the global user profile across every workspace. */
export function buildProfileSynthesisPrompt({ existingProfile = [], projects = [], maxProfile = 12, lang = 'zh' }) {
  const tr = (zh, en) => pick(lang, zh, en)
  const lines = [
    tr(
      '请总结这位使用者的全局画像，覆盖下面所有工作区。',
      'Summarize this person\'s global profile across every workspace below.',
    ),
    tr(
      '注意：只有「用户原话」是使用者本人说的话；其他标题/摘要/知识条目可能由助手生成，仅作背景，不能当作使用者特征。',
      'Note: only "User text" lines are the user\'s own words; other titles/summaries/knowledge items may be assistant-generated background and must not be treated as user traits.',
    ),
    '',
    tr('【已有画像（优先在已有条目上补充或修正）】', '[Existing profile entries (prefer refining these)]'),
  ]
  if (existingProfile.length === 0) {
    lines.push(tr('（无）', '(none)'))
  } else {
    for (const entry of existingProfile) {
      lines.push(
        `- [${entry.facet || 'preference'}] ${entry.title} — ${truncate(entry.summary || entry.preview || '', 200)}`,
      )
    }
  }
  lines.push('', tr('【工作区资料】', '[Workspace material]'))
  if (projects.length === 0) {
    lines.push(tr('（无）', '(none)'))
  } else {
    for (const project of projects) {
      lines.push(`### ${project.title}`)
      for (const item of project.items ?? []) {
        const kind =
          item.kind === 'knowledge' ? tr('知识·仅背景', 'knowledge, background only') : tr('过程记忆', 'process memory')
        const detail = item.detail
          ? tr(`；补充：${item.detail}`, `; detail: ${item.detail}`)
          : ''
        lines.push(`- (${kind}) ${item.title} — ${item.summary}${detail}`)
        if (item.userText) {
          lines.push(tr(`  - 用户原话：${item.userText}`, `  - User text: ${item.userText}`))
        }
      }
    }
  }
  lines.push(
    '',
    tr(
      `请只输出如下 JSON（最多 ${maxProfile} 条；不需要 existing 时省略该字段）：`,
      `Output only JSON with this shape (at most ${maxProfile} entries; omit existing when not refining an existing entry):`,
    ),
    '{"profile":[{"facet":"communication","title":"...","summary":"...","evidence":"...","existing":"..."}]}',
  )
  return lines.join('\n')
}

/** Prompt for one finished conversation turn. */
export function buildTurnPrompt({ userText, assistantText, tools = [], projectTitle = '', maxUser = 4000, maxAssistant = 6000, lang = 'zh' }) {
  const tr = (zh, en) => pick(lang, zh, en)
  return [
    tr(`项目：${projectTitle || '(未命名项目)'}`, `Project: ${projectTitle || '(untitled project)'}`),
    '',
    tr('请整理下面这一轮对话。只输出如下结构的 JSON：', 'Organize the conversation turn below. Output only JSON with this shape:'),
    tr(TURN_SCHEMA, TURN_SCHEMA_EN),
    '',
    tr('【用户原始消息】', '[User message]'),
    truncate(asText(userText), maxUser) || tr('（无）', '(none)'),
    '',
    tr('【助手回复】', '[Assistant reply]'),
    truncate(asText(assistantText), maxAssistant) || tr('（无）', '(none)'),
    '',
    tr('【本轮调用的工具】', '[Tools called in this turn]'),
    tools.length > 0 ? tools.join(tr('、', ', ')) : tr('（无）', '(none)'),
  ].join('\n')
}

/** Prompt for reflecting over stored memory records of one project. */
export function buildReflectionPrompt({ projectTitle = '', memories = [], existingKnowledge = [], maxMemories = 14, lang = 'zh' }) {
  const tr = (zh, en) => pick(lang, zh, en)
  const lines = [
    tr(`项目：${projectTitle || '(未命名项目)'}`, `Project: ${projectTitle || '(untitled project)'}`),
    '',
    tr(
      '下面列出该项目近期保存的过程记忆。请反思其中可以沉淀为可复用知识的内容，以及这些记忆里使用者明确表达过的稳定偏好。只输出如下结构的 JSON：',
      'Below are recent process memories saved for this project. Reflect on what can be distilled into reusable knowledge, and on stable preferences the user explicitly expressed in these memories. Output only JSON with this shape:',
    ),
    '{"profile":[{"facet":"communication","text":"..."}],"knowledge":[{"title":"...","summary":"...","body":"..."}]}',
    '',
    tr(
      '要求：knowledge 最多 3 条，只写真正可复用的规范/方法/命令/结论；没有就空数组。profile 只写记忆中使用者明确说过的偏好；没有就空数组。',
      'Requirements: knowledge has at most 3 items and only covers genuinely reusable conventions, methods, commands, or conclusions; use an empty array when none. profile only covers preferences the user explicitly stated in the memories; use an empty array when none.',
    ),
    '',
    tr('【已有知识标题（避免重复）】', '[Existing knowledge titles (avoid duplicates)]'),
    existingKnowledge.slice(0, 24).join(tr('；', '; ')) || tr('（无）', '(none)'),
    '',
    tr('【过程记忆】', '[Process memories]'),
  ]
  for (const memory of memories.slice(0, maxMemories)) {
    const tags = (memory.tags ?? []).join(',')
    lines.push(
      `- [${memory.created || memory.updated || ''}] ${memory.title}${tr(`（${tags || '无标签'}）`, ` (${tags || 'no tags'})`)}`,
      tr(`  摘要：${oneLine(memory.summary, 240)}`, `  Summary: ${oneLine(memory.summary, 240)}`),
    )
  }
  return lines.join('\n')
}
