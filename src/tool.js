/**
 * Agent-facing recall tool.
 *
 * The tool is the model's only entry point. Its description carries the routing
 * rules between the three libraries, and every write needs an explicit
 * confirmation round trip so nothing rewrites memory opportunistically.
 */

import { pick } from './i18n.js'

const DESCRIPTION = `读取本地 Obsidian 记忆库（离线，Markdown 文件）。三个库职责严格不同，先判断意图再选库，不要混合使用：
- profile（用户画像，全局）：使用者的思考习惯、偏好、做事风格、限制、沟通与输出偏好、擅长/薄弱方向。用于"了解我 / 适配我的习惯"。它不是项目资料，也不是过程记录。
- knowledge（项目知识库，项目私有）：静态可复用知识：规范、标准方案、参考资料、命令模板、技术要点。回答"是什么 / 该用什么方法 / 有哪些规则"。
- memory（项目记忆库，项目私有）：过往过程记录：做了什么、为什么这样做、当时的上下文、步骤、踩坑、取舍与结果。回答"之前做了什么 / 当时为什么这么决定 / 延续未完成任务"。

路由规则：问"了解我"→ profile；查资料/学技能/查规范→ knowledge；回溯历史/复盘/延续任务→ memory；无法判断→ action=recall 且 library=all，返回结果按库分节，按需取用，禁止混成一份资料。

写入规则：新增知识用 write_knowledge，过程记录用 append_memory。写入必须二次确认：先不带 confirm 调用，会得到 needsConfirmation 与预览；把预览给用户看过、得到同意后，再带 confirm=true 重试一次。禁止把 memory 记录自动当成 knowledge 技能。画像只能由用户在面板里修改，本工具不能写画像。

自动记忆与进化：插件后台会自动把完成的对话回合写入项目记忆库（相似主题会合并并累加出现次数），并自动从用户明确说出的偏好句提取画像；重复出现或被召回的 memory 会变成 knowledge 提案（status=candidate），只有用户在面板采纳后才参与召回。开启「智能进化」时每轮会调用当前默认模型提炼摘要/偏好/知识提案，失败则回退离线抽取式。可以用 evolution 查看待确认提案，用 evolve 手动触发一次扫描（智能开启时包含一次模型反思）。`

const PARAMETERS = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['recall', 'read', 'list', 'search', 'write_knowledge', 'append_memory', 'evolution', 'evolve', 'status'],
      description: '要执行的操作。',
    },
    library: {
      type: 'string',
      enum: ['auto', 'profile', 'knowledge', 'memory', 'all'],
      description: 'recall/search/list 使用：目标库。auto 按意图自动选择；all 三个库分别返回。',
    },
    query: { type: 'string', description: 'recall/search 的检索问题或关键词。' },
    projectId: { type: 'string', description: '可选：指定项目 ID；省略时使用面板当前项目。' },
    path: { type: 'string', description: 'read 使用的库内相对路径，例如 projects/demo/knowledge/xxx.md。' },
    includeArchived: { type: 'boolean', description: 'list 是否包含已归档或过期记录。' },
    title: { type: 'string', description: 'write_knowledge / append_memory 的记录标题。' },
    summary: { type: 'string', description: '一句话摘要，会写入 frontmatter。' },
    body: { type: 'string', description: 'Markdown 正文。' },
    tags: { type: 'array', items: { type: 'string' }, description: '标签列表。' },
    keywords: { type: 'array', items: { type: 'string' }, description: '触发关键词。' },
    confirm: { type: 'boolean', description: '写入类操作必须由用户确认后设为 true。' },
  },
  required: ['action'],
  additionalProperties: false,
}

function textOf(value) {
  return [{ type: 'text', text: String(value ?? '') }]
}

function formatRecall(result, { withText = true, lang = 'zh' } = {}) {
  if (withText && result.text) return result.text
  return (result.groups ?? [])
    .map((group) => pick(lang, `${group.label}：${group.results.length} 条`, `${group.label}: ${group.results.length} records`))
    .join('\n')
}

export function registerTool(ctx, service) {
  const tools = ctx.get('tools')
  if (!tools || typeof tools.register !== 'function') return () => {}

  return tools.register({
    name: 'obsidian_memory',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          text: { type: 'string' },
        },
        required: ['ok', 'text'],
        additionalProperties: false,
      },
      render: (_args, value) => textOf(value?.text ?? ''),
    },
    async execute(args) {
      const input = args && typeof args === 'object' ? args : {}
      const action = String(input.action ?? '')
      let language = 'zh'
      try {
        language = (await service.call('language'))?.language || 'zh'
      } catch {
        language = 'zh'
      }
      const tr = (zh, en) => pick(language, zh, en)
      try {
        switch (action) {
          case 'recall': {
            const result = await service.call('recall', {
              query: input.query ?? '',
              library: input.library ?? 'auto',
              projectId: input.projectId,
            })
            return { ok: true, text: formatRecall(result, { lang: language }) }
          }
          case 'search': {
            const result = await service.call('search', {
              query: input.query ?? '',
              libraries: input.library && input.library !== 'all' && input.library !== 'auto' ? [input.library] : undefined,
              projectId: input.projectId,
            })
            const lines = result.results.map(
              (hit) =>
                tr(
                  `- [${hit.library}] ${hit.title} — ${hit.summary}\n  - ${hit.detail ? hit.detail.map((segment) => segment.text).join('') : hit.summary}\n  - ${tr(`路径：${hit.path}（相关度 ${hit.score}）`, `Path: ${hit.path} (relevance ${hit.score})`)}`,
                  `- [${hit.library}] ${hit.title} — ${hit.summary}\n  - ${hit.detail ? hit.detail.map((segment) => segment.text).join('') : hit.summary}\n  - Path: ${hit.path} (relevance ${hit.score})`,
                ),
            )
            const text = lines.length === 0
              ? tr(`没有匹配「${result.query}」的记录。`, `No records matched "${result.query}".`)
              : lines.join('\n')
            // Surface a non-fatal embedding failure so the model can mention it.
            const embeddingNote = result.embedding?.error
              ? tr(`\n（向量检索失败，已回退词法检索：${result.embedding.error}）`, `\n(Vector retrieval failed; fell back to lexical search: ${result.embedding.error})`)
              : ''
            return { ok: true, text: `${text}${embeddingNote}` }
          }
          case 'read': {
            const result = await service.call('readRecord', { path: input.path })
            const record = result.record
            return {
              ok: true,
              text: [
                `# ${record.title}`,
                tr(
                  `类型：${record.type} · 状态：${record.status} · 更新：${record.updated}`,
                  `Type: ${record.type} · status: ${record.status} · updated: ${record.updated}`,
                ),
                tr(`路径：${record.path}`, `Path: ${record.path}`),
                record.tags.length > 0 ? tr(`标签：${record.tags.join(', ')}`, `Tags: ${record.tags.join(', ')}`) : '',
                record.summary ? tr(`摘要：${record.summary}`, `Summary: ${record.summary}`) : '',
                '',
                record.body,
              ]
                .filter((line) => line !== '')
                .join('\n'),
            }
          }
          case 'list': {
            const result = await service.call('listRecords', {
              library: input.library && input.library !== 'all' && input.library !== 'auto' ? input.library : 'knowledge',
              projectId: input.projectId,
              includeArchived: Boolean(input.includeArchived),
            })
            const lines = result.records.map(
              (record) =>
                tr(
                  `- ${record.title} — ${record.summary}（${record.path}）`,
                  `- ${record.title} — ${record.summary} (${record.path})`,
                ),
            )
            return { ok: true, text: lines.length === 0 ? tr('该库暂无记录。', 'No records in this library.') : lines.join('\n') }
          }
          case 'write_knowledge': {
            const result = await service.call('saveRecord', {
              library: 'knowledge',
              projectId: input.projectId,
              confirm: input.confirm === true,
              record: {
                title: input.title,
                summary: input.summary,
                body: input.body,
                tags: input.tags,
                keywords: input.keywords,
              },
            })
            if (result.needsConfirmation) {
              return {
                ok: true,
                text: tr(
                  `这条知识尚未入库，需要用户确认：\n` +
                    `- 标题：${result.preview.title || '(空)'}\n` +
                    `- 标签：${result.preview.tags.join(', ') || '(无)'}\n` +
                    `- 摘要：${result.preview.summary || '(空)'}\n` +
                    `- 正文长度：${result.preview.characters} 字\n\n` +
                    `请把以上内容给用户看，得到同意后带 confirm=true 再次调用。`,
                  `This knowledge item has not been stored yet; user confirmation is required:\n` +
                    `- Title: ${result.preview.title || '(empty)'}\n` +
                    `- Tags: ${result.preview.tags.join(', ') || '(none)'}\n` +
                    `- Summary: ${result.preview.summary || '(empty)'}\n` +
                    `- Body length: ${result.preview.characters} characters\n\n` +
                    `Show the above to the user, and call again with confirm=true after they agree.`,
                ),
              }
            }
            return {
              ok: true,
              text: tr(
                `已入库：${result.record.title}（${result.record.path}）`,
                `Stored in knowledge: ${result.record.title} (${result.record.path})`,
              ),
            }
          }
          case 'append_memory': {
            const result = await service.call('appendMemory', {
              projectId: input.projectId,
              confirm: input.confirm === true,
              title: input.title,
              summary: input.summary,
              body: input.body,
              tags: input.tags,
              keywords: input.keywords,
              source: 'agent-tool',
            })
            if (result.needsConfirmation) {
              return {
                ok: true,
                text: tr(
                  `这条过程记录尚未写入，需要用户确认：\n` +
                    `- 标题：${result.preview.title || '(空)'}\n` +
                    `- 摘要：${result.preview.summary || '(空)'}\n` +
                    `- 正文长度：${result.preview.characters} 字\n\n` +
                    `请把以上内容给用户看，得到同意后带 confirm=true 再次调用。`,
                  `This process record has not been written yet; user confirmation is required:\n` +
                    `- Title: ${result.preview.title || '(empty)'}\n` +
                    `- Summary: ${result.preview.summary || '(empty)'}\n` +
                    `- Body length: ${result.preview.characters} characters\n\n` +
                    `Show the above to the user, and call again with confirm=true after they agree.`,
                ),
              }
            }
            return {
              ok: true,
              text: tr(
                `已写入项目记忆：${result.record.title}（${result.record.path}）`,
                `Written to project memory: ${result.record.title} (${result.record.path})`,
              ),
            }
          }
          case 'evolution': {
            const result = await service.call('evolution', { projectId: input.projectId })
            const board = result.settings
            const onOff = (value) => (value ? tr('开', 'on') : tr('关', 'off'))
            const lines = [
              tr(
                `自动记忆：${onOff(board.autoCapture)} · 自动进化：${onOff(board.autoEvolve)} · 自动画像：${onOff(board.autoProfileEvolution)} · 画像总结：${onOff(board.profileSynthesis)} · 知识提案：${onOff(board.autoKnowledgePromotion)} · 智能进化：${
                  board.smartEvolution
                    ? `开（${result.smart?.activeModel || '默认模型'}${result.smart?.serviceAvailable ? '' : '，服务不可用'}）`
                    : '关'
                }`,
                `Auto-capture: ${onOff(board.autoCapture)} · Auto-evolve: ${onOff(board.autoEvolve)} · Auto-profile: ${onOff(board.autoProfileEvolution)} · Profile synthesis: ${onOff(board.profileSynthesis)} · Knowledge proposals: ${onOff(board.autoKnowledgePromotion)} · Smart evolution: ${
                  board.smartEvolution
                    ? `on (${result.smart?.activeModel || 'default model'}${result.smart?.serviceAvailable ? '' : ', service unavailable'})`
                    : 'off'
                }`,
              ),
              tr(
                `当前项目：${result.project ? result.project.title : '(未选择)'}`,
                `Active project: ${result.project ? result.project.title : '(none)'}`,
              ),
              tr(
                `待确认知识提案 ${result.candidates.length} 个 · 自动识别画像 ${result.autoProfile.length} 条`,
                `Pending knowledge proposals: ${result.candidates.length} · auto profile entries: ${result.autoProfile.length}`,
              ),
            ]
            for (const candidate of result.candidates) {
              lines.push(tr(`- 提案：${candidate.title} — ${candidate.summary}（${candidate.path}）`, `- Proposal: ${candidate.title} — ${candidate.summary} (${candidate.path})`))
            }
            for (const profile of result.autoProfile.slice(0, 8)) {
              lines.push(tr(`- 自动画像：${profile.title} — ${profile.summary}`, `- Auto profile: ${profile.title} — ${profile.summary}`))
            }
            lines.push(tr('知识提案只能由用户在面板中采纳或忽略。', 'Knowledge proposals can only be accepted or dismissed by the user in the panel.'))
            return { ok: true, text: lines.join('\n') }
          }
          case 'evolve': {
            const result = await service.call('runEvolution')
            return {
              ok: true,
              text: tr(
                `扫描 ${result.projects} 个项目，新增 ${result.proposals} 个知识提案。等待用户在面板中确认。`,
                `Scanned ${result.projects} projects and added ${result.proposals} knowledge proposals. Waiting for user confirmation in the panel.`,
              ),
            }
          }
          case 'status': {
            const result = await service.call('status')
            const status = result.status
            const enabledLibraries = Object.entries(status.settings.recall)
              .filter(([, on]) => on)
              .map(([name]) => name)
            return {
              ok: true,
              text: [
                tr(`已配置：${status.configured ? '是' : '否'}`, `Configured: ${status.configured ? 'yes' : 'no'}`),
                tr(`vault：${status.vaultRoot || '(未设置)'}`, `Vault: ${status.vaultRoot || '(not set)'}`),
                tr(`存储目录：${status.storageDir}`, `Storage directory: ${status.storageDir}`),
                tr(`布局：${status.layout}`, `Layout: ${status.layout}`),
                tr(
                  `开启召回：${enabledLibraries.join(', ') || '(全部关闭)'}`,
                  `Recall enabled: ${enabledLibraries.join(', ') || '(all off)'}`,
                ),
              ].join('\n'),
            }
          }
          default:
            return { ok: false, text: tr(`未知 action：${action}`, `Unknown action: ${action}`) }
        }
      } catch (error) {
        return { ok: false, text: tr(`操作失败：${error?.message ?? String(error)}`, `Operation failed: ${error?.message ?? String(error)}`) }
      }
    },
  })
}
