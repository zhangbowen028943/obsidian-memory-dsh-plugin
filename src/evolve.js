/**
 * Evolution helpers: pure functions that turn a finished conversation turn into
 * memory/profile material. No filesystem access here — the service applies the
 * results, so every step stays testable without a vault.
 *
 * The extraction is deliberately extractive (no model call in the plugin):
 * a capture is a structured log of what the person asked and what the assistant
 * answered, and a profile signal is an explicit preference sentence the person
 * wrote. Nothing is inferred from tool output or from the assistant's own words.
 */

import { asList, asText } from './frontmatter.js'
import { pick } from './i18n.js'
import { tokenize } from './search.js'
import { oneLine, nowIso, truncate } from './util.js'

/** Flattens content blocks to visible text. Reasoning and tool blocks are excluded. */
export function blocksToText(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim()
}

const STOPWORDS = new Set([
  '的', '了', '和', '是', '我', '你', '在', '就', '不', '都', '也', '有', '这', '那', '要', '会', '着', '把', '被', '让', '与', '及',
  '我们', '你们', '他们', '可以', '这个', '那个', '什么', '怎么', '为什么', '因为', '所以', '如果', '然后', '就是', '不是', '没有',
  '已经', '需要', '时候', '现在', '一个', '这些', '那些', '以及', '或者', '但是', '而且', '对于', '进行', '使用', '通过', '之前',
  '之后', '里面', '方面', '问题', '方法', '一下', '这样', '那样', '非常', '比较', '应该', '能够', '可能', '需要', '直接', '关于',
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'have', 'will', 'your', 'you', 'are', 'was', 'were', 'but', 'not', 'can',
  'all', 'one', 'two', 'use', 'using', 'into', 'when', 'then', 'there', 'their', 'about', 'would', 'should', 'could', 'been',
  'they', 'them', 'what', 'which', 'how', 'why', 'where', 'who', 'our', 'out', 'more', 'some', 'any', 'each', 'also', 'only',
  'very', 'just', 'like', 'make', 'made', 'get', 'got', 'let', 'its', 'it', 'is', 'to', 'of', 'in', 'on', 'at', 'by', 'as',
  'an', 'or', 'be', 'do', 'does', 'did', 'has', 'had', 'if', 'so', 'we', 'he', 'she', 'his', 'her', 'my', 'me', 'up', 'no',
])

/** Extracts a few high-signal keywords; CJK bigrams and latin words only. */
export function extractKeywords(text, max = 6) {
  const tokens = [...tokenize(text).entries()]
    .filter(([token]) => token.length >= 2 && !/^\d+$/.test(token) && !STOPWORDS.has(token))
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
  const keywords = []
  for (const [token] of tokens) {
    if (keywords.length >= max) break
    if (keywords.some((existing) => existing === token)) continue
    keywords.push(token)
  }
  return keywords
}

export function unionList(a, b, max = 12) {
  const out = []
  for (const item of [...asList(a), ...asList(b)]) {
    if (item !== '' && !out.includes(item)) out.push(item)
  }
  return out.slice(0, max)
}

/** Builds the memory record draft for one finished turn. */
export function buildMemoryDraft({ userText, assistantText, tools = [], sessionId = '', turn = 0, maxChars = 4000, lang = 'zh' }) {
  const user = asText(userText)
  const assistant = asText(assistantText)
  const tr = (zh, en) => pick(lang, zh, en)
  const toolNames = [...new Set(tools.map((name) => asText(name)).filter(Boolean))].slice(0, 12)

  const firstLine = user
    .split(/\r?\n/)
    .map((line) => line.replace(/^[#>*\-\s\d.、]+/, '').trim())
    .find((line) => line !== '')
  const title = truncate(firstLine || assistant.replace(/\s+/g, ' ').trim() || tr('未命名过程', 'Untitled process'), 40)
  const summary = oneLine(assistant || user, 220)

  const budget = Math.max(400, maxChars)
  const userBudget = Math.floor(budget * 0.35)
  const assistantBudget = budget - userBudget
  const sections = []
  sections.push(tr('## 目标', '## Goal'))
  sections.push(truncate(user, userBudget) || tr('（本回合没有用户输入）', '(No user input in this turn)'))
  sections.push('')
  sections.push(tr('## 过程', '## Process'))
  sections.push(
    toolNames.length > 0
      ? tr(`调用的工具：${toolNames.join('、')}`, `Tools called: ${toolNames.join(', ')}`)
      : tr('本回合没有工具调用。', 'No tools were called in this turn.'),
  )
  sections.push('')
  sections.push(tr('## 结果', '## Result'))
  sections.push(truncate(assistant, assistantBudget) || tr('（没有助手文本输出）', '(No assistant text output)'))
  sections.push('')
  sections.push(tr('## 来源', '## Source'))
  sections.push(
    tr(
      `自动记忆 · 会话 ${sessionId || '(unknown)'} · 第 ${turn} 轮 · ${nowIso()}`,
      `Auto-capture · session ${sessionId || '(unknown)'} · turn ${turn} · ${nowIso()}`,
    ),
  )

  return {
    title,
    summary,
    body: sections.join('\n'),
    tags: ['auto-capture'],
    keywords: extractKeywords(`${user}\n${summary}`, 6),
    tools: toolNames,
    userChars: user.length,
    assistantChars: assistant.length,
  }
}

const PREFERENCE_CUES = [
  '我喜欢',
  '我不喜欢',
  '我更喜欢',
  '我偏好',
  '我更倾向',
  '我习惯',
  '我通常',
  '我总是',
  '我擅长',
  '我不擅长',
  '我讨厌',
  '我忌讳',
  '我希望你',
  '请你',
  '请始终',
  '请一直',
  '以后都',
  '今后都',
  '每次都',
  '不要用',
  '别用',
  '禁止用',
  '回答要',
  '回复要',
  '输出要',
  '用中文回答',
  '用英文回答',
  '按我的',
  // English cues are matched case-insensitively below.
  'i prefer',
  'i like',
  'i dislike',
  "i don't like",
  'i do not like',
  'i usually',
  'i always',
  'i tend to',
  'i hate',
  "i'm good at",
  'i am good at',
  "i'm not good at",
  'i am not good at',
  'please always',
  'please never',
  'from now on',
  "don't use",
  'do not use',
  'always use',
  'never use',
  'answer in',
  'reply in',
  'respond in',
  'keep answers',
]

/**
 * Returns explicit preference statements the person wrote in this turn.
 * Questions, code blocks, and very short/long fragments are skipped.
 */
export function extractPreferenceSentences(userText, max = 2) {
  const text = asText(userText)
  if (text === '') return []
  const withoutCode = text.replace(/```[\s\S]*?```/g, ' ')
  const pieces = withoutCode.match(/[^。！？!?；;\n]+[。！？!?；;\n]?/g) ?? []
  const out = []
  for (const raw of pieces) {
    const sentence = raw
      .replace(/^[#>*\-\s\d.、]+/, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (sentence.length < 6 || sentence.length > 160) continue
    if (/[?？]\s*$/.test(sentence)) continue
    if (/^(https?:\/\/|`)/.test(sentence)) continue
    const lowered = sentence.toLowerCase()
    if (!PREFERENCE_CUES.some((cue) => lowered.includes(cue))) continue
    if (out.some((existing) => tokenOverlap(existing, sentence) >= 0.8)) continue
    out.push(sentence)
    if (out.length >= max) break
  }
  return out
}

function tokenOverlap(a, b) {
  const left = tokenize(a)
  const right = tokenize(b)
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const token of left.keys()) if (right.has(token)) shared += 1
  return shared / Math.min(left.size, right.size)
}

/** Maps a preference sentence to a profile facet. */
export function inferFacet(sentence) {
  const text = String(sentence ?? '')
  if (/(代码|变量|命名|注释|函数|实现|写法|缩进|类型|测试|重构)/.test(text)) return 'code-style'
  if (/(文档|格式|markdown|表格|清单|排版|标题)/i.test(text)) return 'doc-format'
  if (/(不能|不要|别|禁止|讨厌|忌讳|避免|受不了)/.test(text)) return 'taboo'
  if (/(回答|回复|沟通|语气|简洁|详细|解释|中文|英文|结论|解释)/.test(text)) return 'communication'
  if (/(输出|结构|列表|段落|示例)/.test(text)) return 'output'
  if (/(学习|节奏|步骤|慢慢|快速|一步步)/.test(text)) return 'pacing'
  if (/(擅长|薄弱|不熟|熟悉)/.test(text)) return 'strength'
  // English preference sentences (same order of precedence).
  if (/\b(code|variable|naming|comment|function|indent|typescript|test|refactor)\b/i.test(text)) return 'code-style'
  if (/\b(doc|document|markdown|table|checklist|format|formatting|heading|headings)\b/i.test(text)) return 'doc-format'
  if (/\b(never|don't|do not|avoid|hate|forbid|taboo)\b/i.test(text)) return 'taboo'
  if (/\b(answer|reply|respond|tone|concise|brief|detailed|explain|english|chinese|conclusion)\b/i.test(text)) {
    return 'communication'
  }
  if (/\b(output|structure|list|bullets|paragraph|example)\b/i.test(text)) return 'output'
  if (/\b(learn|learning|pace|step by step|slowly|quickly)\b/i.test(text)) return 'pacing'
  if (/\b(good at|strong at|familiar|unfamiliar|weak at)\b/i.test(text)) return 'strength'
  return 'preference'
}

/** Title for a preference profile entry. */
export function preferenceTitle(sentence) {
  return truncate(asText(sentence), 36)
}

/** Appends one dated continuation section to an existing memory body. */
export function appendContinuation(body, sectionTitle, addition, lang = 'zh') {
  const base = String(body ?? '').trimEnd()
  const heading = pick(lang, '## 续记 · ', '## Follow-up · ')
  return `${base}\n\n${heading}${sectionTitle}\n${truncate(asText(addition), 1200)}\n`
}
