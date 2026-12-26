# Obsidian 记忆库 — DeepSeek Harness 插件

三库本地离线长期记忆，数据源是你自己的 Obsidian 库。插件只做读取、调度、展示、写入；没有云端、没有隐藏索引。

- 插件包名：`@local/obsidian-memory`
- Loader 行 id：`obsidian-memory`
- 面板位置：左侧栏图标（`sidebar.panellist`）→ 中央面板（`main` 槽的 `obsidian-memory` 键）
- 模型入口：`obsidian_memory` 工具 + 系统提示中的轻量画像段落
- 开源仓库：https://github.com/zhangbowen028943/obsidian-memory-dsh-plugin （MIT 许可）

### 安装

1. 克隆或下载本仓库，把目录放进你的 DSH profile 里 `node_modules/@local/obsidian-memory`（或用 `pnpm add link:<本目录>` 链接）。
2. 在 profile 的 `cordis.patch.yml` 中插入本插件的 patch 行：

   ```yaml
   - id: obsidian-memory
     name: '@local/obsidian-memory'
     config:
       vaultRoot: 'D:\path\to\your\ObsidianVault'
       storageDir: 'dsh-memory'
   ```

3. 重启 DSH（或在插件管理器里启用），左侧栏会出现 Obsidian 图标；打开面板后可在「配置」页改 vault 路径并初始化目录结构。

> 全部数据只保存在你自己的 Obsidian 库 `<storageDir>/` 内；插件不会把任何内容上传到云端。可选能力（智能进化、向量检索）在你显式开启并填写端点后才会外发文本，详见第 8 节。

---

## 1. 整体架构设计

### 1.1 双半结构

```
┌───────────────────────── 浏览器（Client half: client.js） ─────────────────────────┐
│  SidebarIcon ──点击──▶ main[obsidian-memory] = Panel                              │
│  Panel：画像 / 项目管理 / 当前项目 / 自动进化 / 管理 / 配置 / 操作日志             │
│  数据访问：唯一出口 fetch POST /obsidian-memory/api                                 │
└───────────────────────────────────────┬───────────────────────────────────────────┘
                                        │ 浏览器 Cookie 鉴权 + Host/Origin 校验
┌───────────────────────────────────────▼───────────────────────────────────────────┐
│ Host half（index.js + src/*）                                                      │
│  http.js   精确路由 + connection.requestRejection() 鉴权 + JSON 分发               │
│  service.js 方法表（面板与工具共用同一实现）                                        │
│  ┌──────────┬──────────┬──────────┬────────────┬──────────┬──────────┐            │
│  │ profile  │ projects │knowledge │  memory    │ records  │  search  │            │
│  └──────────┴──────────┴──────────┴────────────┴──────────┴──────────┘            │
│  capture.js  ← session/event：按轮缓冲 → 记忆捕获                                   │
│  autorecall.js ← 用户消息 → 检索 → agent/pre-step 等待 → 系统提示动态上下文          │
│  smart.js    ← 可选模型提炼 / 反思（ctx.llm），失败回退抽取式                        │
│  evolve.js   ← 相似合并 / 偏好提取 / 知识提案（候选需用户采纳）                      │
│  vault.js  唯一文件出口：路径词法检查 + realpath 越界检查 + 原子写 + fs.watch 通知   │
│  systemPrompt.section  ← 自动画像摘要（30s 刷新）                                   │
│  tools.register        ← obsidian_memory（意图路由 + 二次确认写入）                 │
└───────────────────────────────────────┬───────────────────────────────────────────┘
                                        │ node:fs/promises
                        <vault>/dsh-memory/**   （Obsidian 可直接打开）
```

### 1.2 为什么这样分工

- **Client 不碰文件系统**。浏览器侧只做渲染与交互，所有持久化都经 Host。这样越界检查、原子写、frontmatter 编解码只有一份实现。
- **静态 Client 模块无法直接调到 Host 插件对象**。已安装插件的浏览器包只能 `require` 平台基线模块，`host.call()` 只对动态包开放。因此面板与 Host 之间用一条**显式 HTTP 路由**：`ctx.webServer.register({ kind: 'exact', path: '/obsidian-memory/api' })`，并用 `ctx.connection.requestRejection({ headers })` 复用 Harness 自己的 Host/Origin 与浏览器 Cookie 鉴权策略（未鉴权请求得到 401）。
- **一次实现，两个调用方**。`src/service.js` 是唯一的方法表：面板走 HTTP，模型走 `obsidian_memory` 工具，两者调用完全相同的方法，失败原因也相同。
- **画像自动注入走系统提示**。`systemPrompt.section()` 提供同步文本回调，所以插件维护一份内存里的画像摘要缓存（启动时构建，写入后重建，另每 30 秒重读，以便吸收 Obsidian 里的外部编辑）。
- **召回文本需要落到会话**。面板的「注入上下文」调用 Host 记录的最近活跃 Agent 的 `Agent.inject({ content, source })`，把召回结果作为模型可见上下文送入下一次请求。

### 1.3 模块职责

| 文件 | 职责 |
|---|---|
| `index.js` | Host 入口：注册路由、工具、提示段落、Agent 生命周期监听、自动记忆监听、自动召回监听、外部改动监听、画像摘要定时器 |
| `src/vault.js` | Obsidian 文件服务：路径规范化、越界拒绝、目录布局、原子写、递归列举、移入 `.trash` |
| `src/frontmatter.js` | 无依赖的 YAML 子集编解码（标量 + 字符串列表，块式与行内式） |
| `src/records.js` | 记录规范化、字段校验、通用读写/改状态/健康检查 |
| `src/settings.js` | 运行时设置（`<storage>/settings.json`）与默认值/夹取 |
| `src/logs.js` | 每日一份的操作日志 Markdown |
| `src/projects.js` | 项目管理器：目录扫描即注册表、创建/更新/归档/删除、导入导出 |
| `src/profile.js` | 用户画像库（全局）与注入摘要构建 |
| `src/knowledge.js` | 项目知识库（项目私有） |
| `src/memory.js` | 项目记忆库（项目私有） |
| `src/search.js` | 分词、字段加权评分、词频余弦相似度、片段高亮；可选融合向量分数 |
| `src/embeddings.js` | 可选的 OpenAI 兼容 `/embeddings` 客户端、向量缓存与向量相似度计算 |
| `src/i18n.js` | Host 侧语言选择（`zh` / `en`）与文案取值 |
| `src/recall.js` | 意图分类、按库召回（禁止混合）、召回文本渲染（跟随语言） |
| `src/service.js` | 方法表（面板与工具共用），含 captureTurn、evolution、采纳/忽略提案、语言同步、嵌入缓存预热 |
| `src/capture.js` | 自动记忆：监听 `session/event`，按轮缓冲并在 `turn/end` 提交 |
| `src/autorecall.js` | 自动召回：用户消息触发检索，`agent/pre-step` 等待并在系统提示中注入上下文 |
| `src/smart.js` | 智能进化与跨工作区画像总结的提示词（中/英）、模型输出 JSON 解析与规范化（失败回退抽取式） |
| `src/evolve.js` | 进化纯函数：记忆草稿构造、偏好句提取、关键词、续记合并 |
| `src/http.js` | 面板专用精确路由 + 鉴权 + 请求分发 |
| `src/tool.js` | `obsidian_memory` 工具定义与全部 action |
| `src/prompt.js` | 系统提示中的画像段落注册 |
| `src/util.js` | 本地时间戳、短 id/别名、文本截断等小工具 |
| `client.js` | 浏览器半：侧栏图标 + 七页面板（自动进化、管理），惰性 CJS factory，无 JSX |
| `locale/{en,zh}.json` | Plugin Manager 显示标题/描述/详情文档路径 |
| `icon.svg` | 插件图标（原创） |
| `docs/DETAIL.md` | 插件详情页文档 |
| `test/smoke.mjs` | Host 侧端到端冒烟测试 |

### 1.4 两个关键扩展点

浏览器半只注册两处，宿主自己的侧栏按钮与面板容器负责其余：

```js
return {
  inject: ['slots'],
  apply(ctx) {
    ctx.slots.inject('sidebar.panellist', () =>
      ctx.slots.register({ name: 'sidebar.panellist', id: 'obsidian-memory', order: 40, label }, SidebarIcon),
    )
    ctx.slots.inject('main', () =>
      ctx.slots.register({ name: 'main', key: 'obsidian-memory' }, () => h(Panel, { ctx })),
    )
  },
}
```

Host 半把模型入口注册成一个工具，描述里直接写明三库路由规则：

```js
export function apply(ctx, config) {
  const service = createService({ ctx, config: config ?? {} })
  ctx.effect(() => registerHttp(ctx, service))    // 面板路由（连接鉴权）
  ctx.effect(() => registerTool(ctx, service))    // obsidian_memory
  ctx.effect(() => registerPrompt(ctx, service))  // 系统提示中的画像摘要
  ...
}
```

---

## 2. 目录结构

### 2.1 插件包

```
Obsidian Knowledge Base/
├─ package.json
├─ cordis.patch.yml          # 插入 obsidian-memory 行
├─ index.js
├─ client.js
├─ icon.svg
├─ locale/{en,zh}.json
├─ docs/DETAIL.md
├─ src/                      # 22 个 Host 模块
└─ test/smoke.mjs
```

### 2.2 Obsidian 库内（固定结构）

```
<vaultRoot>/<storageDir>/                 storageDir 默认 dsh-memory
├─ settings.json                          运行时开关（不重启即可生效）
├─ user-profile/                          ① 用户画像库（全局唯一）
│  ├─ <记录>.md
│  └─ ...
├─ projects/{项目ID}/
│  ├─ project.md                          项目元数据（type: project）
│  ├─ knowledge/                          ② 项目知识库
│  │  └─ <记录>.md
│  └─ record/                             ③ 项目记忆库
│     └─ <记录>.md
├─ logs/YYYY-MM-DD.md                     操作日志
└─ .trash/                                删除的记录与项目（可手动恢复）
```

---

## 3. 数据模型

每条记录 = 一个 Markdown 文件，文件名即记录 id。frontmatter 固定字段：

```markdown
---
id: build-and-release
type: knowledge
title: 构建与发布命令
project: demo
tags:
  - build
  - 规范
keywords:
  - 构建
  - 发布
  - pnpm
status: active
created: 2026-12-09T23:17:40+08:00
updated: 2026-12-09T23:20:02+08:00
summary: 本项目用 pnpm build 构建，产物在 dist
---

```bash
pnpm install
pnpm build
```
```

| 字段 | 必需 | 说明 |
|---|---|---|
| `type` | 是 | `user-profile` / `project` / `knowledge` / `memory` / `operation-log` |
| `title` | 是 | 标题 |
| `tags` | 是（可为空列表） | 标签 |
| `created` / `updated` | 是 | 本地 ISO-8601（带时区偏移），Obsidian 识别为日期属性 |
| `keywords` | 是（可为空列表） | 触发关键词，检索权重高于正文 |
| `summary` | 是 | 摘要，缺失时写入时按正文前 160 字自动生成 |
| `project` | 项目库 | 所属项目 id |
| `status` | 否 | `active`（默认）/ `archived` / `expired` |
| `facet` | 画像库 | 画像维度：thinking / code-style / pacing / taboo / doc-format / strength / weakness / communication / output |
| `expires` | 否 | 过期时间（标记过期时写入） |
| `source` | 否 | 来源标记（`conversation`、`agent-tool` 等） |

不认识的键会被保留；能读但不能安全重写的文件不会被静默覆盖。

---

## 4. 三大库的边界与调用规则

### 4.1 用户画像库（全局）

- 作用：理解使用者的思维习惯、偏好、做事风格、限制、表达与输出偏好、能力背景，用来**对齐模型的工作方式**。
- 调用：默认每次对话自动注入一段摘要（≤ `profilePromptBudget` 字，默认 900），段首明确要求「**先读用户画像**」；切换项目/工作区不会清空，新会话、切换项目时都会先注入。可在配置页关闭。
- 写入：`obsidian_memory` 工具**没有**写画像的 action；面板手动写入仍需二次确认。除人工编辑外，画像还可以来自：
  - 「自动提取偏好到画像」：只提取你明确说出的偏好句（`source: auto-evolved`）；
  - 「模型自动总结全部工作区画像」：模型读取**所有**工作区的过程记忆（重点是其中的「用户原话」）与知识背景，跨项目推断稳定特征（`source: profile-synthesis`，见 4.10）。

### 4.2 项目知识库（项目私有｜技能与知识）

- 作用：静态、可复用的知识——规范、标准方案、参考资料、命令模板、技术要点。回答“是什么 / 该用什么方法 / 有哪些规则”。
- 调用：`library=knowledge`，或用工具按意图自动路由。默认只读当前项目；打开 `crossProjectSearch` 后并集当前项目与其他项目，结果带项目标签。
- 写入：`write_knowledge`（先预览、确认后 `confirm=true`）。

### 4.3 项目记忆库（项目私有｜过程长期记忆）

- 作用：过程日志——做了什么、为什么这样做、当时的上下文、步骤、踩坑、取舍、结果。回答“之前做了什么 / 当时为什么这样决定 / 延续未完成任务”。
- 调用：`library=memory`。**不会被自动当作知识库技能使用**，也不会被自动提升成知识库条目。
- 写入：`append_memory` 追加新记录，不覆盖旧记录。

### 4.4 意图路由

`src/recall.js` 用带权信号判断意图：

- 记忆强信号（权重 3）：之前、上次、当时、回顾、复盘、为什么这么、踩坑、延续、未完成、做过、上一个会话……
- 知识强信号（权重 3）：规范、标准、参考、资料、文档、技能、规则、模板、知识点……
- 画像强信号（权重 2–4）：画像、我擅长、我讨厌、我的风格、忌讳、适配我、了解我、偏好、沟通……
- 泛疑问“怎么 / 如何”权重 1，不会盖过强信号。

命中单一库 → 只读该库；命中多个库打平或完全无信号 → `all`，但**按库分节返回**，并在文本里明确“不要混成一份资料”。调用方还可 `library=profile|knowledge|memory` 强制只用一个库。

### 4.5 自动记忆与进化（Autopilot）

**自动记忆（默认开）**

- 监听 `session/event`，把每一轮（`turn/start` → 用户消息 → 助手消息 → 工具调用 → `turn/end`）聚合为一条项目记忆。
- 只记录 `source.kind === 'user'` 的人类输入；插件注入的上下文（如 mnemon 运行时记忆）与子代理/侧边会话不记录，避免把注入内容当成人说的话。
- 归属：当前项目优先；没有当前项目时按会话工作目录（`session.header.cwd`）匹配已有项目（`project.md` 的 `workspace` 字段），匹配不到则自动创建并在设置里记为当前项目。
- 正文结构：`## 目标`（用户输入）、`## 过程`（工具名）、`## 结果`（助手文本）、`## 来源`（会话/轮次/时间）；frontmatter 追加 `session`、`turn`、`captureKey`、`occurrences`、`confidence`、`uses`、`lastCapturedAt`。`captureKey = sessionId:turn` 保证同一轮重复事件不会重复入库（`turn/end` 原因 `forked` 会跳过）。

**自动进化（默认开）**

- **相似合并**：新回合与已有记忆的词向量相似度 ≥ `mergeThreshold`（默认 0.55）时，不新建文件，而是追加「续记」段落、`occurrences+1`、`confidence+0.06`。
- **偏好提取**：从用户明确说出的偏好句（如「我习惯…」「以后都…」「不要用…」「我喜欢…」）提取画像，合并到已有画像或新建画像（`source: auto-evolved`、`facet` 自动归类），随后自动进入系统提示的画像摘要。问句、代码块、过短/过长片段会被忽略；图片/文件块不参与。
- **知识提案**：当一条记忆的 `occurrences` 或 `uses` ≥ `promotionThreshold`（默认 3）且 `confidence ≥ 0.6`，会生成 `status: candidate` 的知识记录。候选默认不出现在列表、不参与召回；在「自动进化」页**采纳**后变为 `active`，**忽略**则移入 `.trash`。原规范「记忆不自动当成知识技能」仍然成立：自动的只是提案，不是生效。
- **召回反馈**：每次召回会给命中的记录异步累加 `uses` 并小幅提高 `confidence`（尽力而为，不阻塞召回）。
- **手动触发**：面板「自动进化」页的「立即扫描一次」，或工具 `obsidian_memory` 的 `evolve` action；`evolution` action 与进化页可查看待确认提案和自动识别画像。所有自动记忆/进化动作写入当日操作日志。

**智能进化（Smart，可选，默认开）**

- 开启后，每轮自动记忆会在写入前调用 Host 的 `ctx.llm` 服务（使用当前默认模型，或 `smartProvider`/`smartModel` 指定的路由）做一次结构化提炼，输出：记忆标题/摘要/标签/关键词、明确的用户偏好句、可复用知识提案。调用带 45 秒超时。
- 模型返回必须是 JSON；`src/smart.js` 会剥掉代码块并规范化字段。偏好句写入画像（仍受 `autoProfileEvolution` 控制），知识只生成 `status: candidate` 提案（受 `autoKnowledgePromotion` 控制），不会直接生效。
- 任何失败（无模型、服务不可用、超时、格式不合法）都会回退到原有离线抽取式流程，并在自动记忆结果中记录 `smartError`。
- 「立即扫描一次」在开启智能进化时还会做一次**反思**：把当前项目近期记忆交给模型，提炼最多 3 条知识提案和用户偏好，去重后生成候选。
- 模型调用会产生额外 token 消耗；不需要时在「自动进化」页关闭「智能进化」即可完全回到离线路径。

> 说明：离线路径本身不调用模型；智能进化是可选增强。自动记忆仍是结构化保存用户输入与助手最终文本，画像提取在智能关闭时基于明确的偏好句式。

### 4.6 自动召回注入（Auto recall，默认开）

- 触发：监听 `session/event` 的 `user/message`（仅 `source.kind === 'user'`，跳过子代理/侧边会话），对用户原始消息调用 `autoRecall`。
- 归属：当前项目优先；否则按会话 `header.cwd` 匹配 `project.md` 的 `workspace`；不会为自动召回新建项目。
- 范围：只召回**项目知识库**与**项目记忆库**（画像由 4.1 的系统提示摘要负责，避免重复），并受 `autoRecallKnowledge`/`autoRecallMemory` 与各自的 `recall.*` 开关控制。
- 质量门槛：按 `autoRecallMinScore`（默认 0.25）过滤，每库最多 `autoRecallLimit`（默认 3）条，整块最多 `autoRecallMaxChars`（默认 1200 字）。
- 注入方式：`agent/pre-step` 等待本轮 recall 完成（最多 3 秒）后继续步骤；通过 `systemPrompt.context('obsidian-memory:auto-recall', order 45)` 作为**运行时上下文**进入系统提示，而不是对话气泡。无命中时上下文为空。
- 命中记录会像手动召回一样累加 `uses`/`confidence`。
- 关闭：配置页「自动召回注入（每轮）」总开关，或单独关闭知识/记忆召回。

### 4.7 Obsidian 首页索引（Index page，默认开）

- 在存储目录生成 `index.md`：项目列表（链接到 `project.md` 与知识/记忆/提案计数）、最近更新的用户画像、最近 12 条记录（链接 + 摘要 + 项目名）。
- 数据确定性生成；内容未变化时不重写文件；`indexPage` 开关控制，`refreshIndex`（管理页「重建首页索引」）可手动重建。
- 是一份普通 Obsidian 记录（`type: index`），校验正常通过；手动修改会被下次刷新覆盖；不包含 `.trash`。
- 触发：内容类操作日志（write/delete/capture/evolve/import/config）、外部改动 watcher、插件启动后 1.5 秒。

### 4.8 数据与日志语言跟随界面（默认跟随）

- 面板把检测到的界面语言（`zh` / `en`；其它宿主语言按英文）经 `setUiLanguage` 写入 `settings.uiLanguage`。Host 新生成的内容都按该语言输出：
  - 自动记忆标题兜底与正文小节（Goal / Process / Result / Source、Follow-up）、自动识别的偏好画像正文；
  - 知识提案正文（Evolution proposal）、按工作目录自动创建项目的说明；
  - 操作日志的文件标题/摘要、action 名、`failed` 标记与 detail；
  - 首页 `index.md` 的标题、分节、计数与空状态；
  - 系统提示中的画像摘要、召回文本与库标签、自动召回上下文、工具输出；
  - 智能进化的 system / turn / reflection 提示词及输出语言要求。
- 语言切换后，画像摘要与 `index.md` 立即按新语言重建；当天日志文件头更新为新语言；**已写入的旧记录与旧日志行保持不变**（不自动翻译）。
- 离线抽取式路径永远按当前语言生成；智能进化通过提示词要求模型输出指定语言，但模型仍可能不遵守。

### 4.9 可选向量/嵌入检索（默认关）

- 启用条件：`embeddingEnabled=true` 且填写 `embeddingBaseUrl` 与 `embeddingModel`。接口为 OpenAI 兼容的 `POST <baseUrl>/embeddings`（自动补 `/embeddings`；响应支持 `{data:[{embedding}]}` 或 `{embeddings}`）；鉴权用 `embeddingApiKey`，留空时读取环境变量 `DSH_OBSIDIAN_MEMORY_EMBEDDING_API_KEY`。
- 记录文本取 `title + summary + tags + keywords + body`（截 1800 字）；查询与缺失向量按 32 条/批请求；结果缓存在 `<storage>/.cache/embeddings.json`（键为 `model + SHA-256(文本)`，最多 800 条，优先保留近期使用）。缓存写入是静默的（不触发面板刷新与 watcher），不参与校验与全库备份。
- 排序：`final = lexical × (1 − embeddingWeight) + vectorCosine × embeddingWeight`；`lexical` 仍是 `keyword×0.65 + cosine×0.35`（`semanticMatch` 关闭时仅 `keyword`）。`embeddingWeight` 默认 0.5；向量余弦 clamp 到 0–1。
- 失败/超时（`embeddingTimeoutMs` 默认 8000）不影响检索：自动回退词法；`search`/`recall` 结果带 `embedding.error`，工具 `search` 会附带回退说明。
- 自动召回也会使用向量；`agent/pre-step` 等待窗口为 3 秒，首次向量计算未完成则本轮不注入，可先在管理页预热缓存。向量召回的命中同样累加 `uses`。
- 管理页「预热/重建嵌入缓存」为全部生效记录填充缓存。**隐私提示**：启用后查询文本与记录文本会发送到所配置的嵌入端点；API Key 明文保存在 `settings.json`（或使用环境变量）。不需要时关闭即可。

### 4.10 跨工作区用户画像总结（默认开）

- 目标：让模型自己摸索、总结**所有工作区**（项目）的稳定用户特征，而不是只依赖你明确说出的偏好句；这样下次进入任意项目或新会话时，注入的画像更完整、更贴近你。
- 证据：遍历所有项目的**生效过程记忆**与知识记录（`profileSynthesisMaxRecords`，默认 60，按项目轮转以保证每个工作区都有代表；优先取带「用户原话」的记忆）。提示词要求只把「用户原话」当作使用者特征证据，明确禁止把助手/插件的代码风格、工程流程、自检清单等当成用户画像。
- 合并：模型输出最多 12 条（facet/title/summary/evidence/可选 existing）；优先按 `existing` 标题或语义相似度匹配已有画像，更新自动画像条目（`occurrences`/`confidence` 递增），相似度接近手动条目时只跳过、不覆盖人工画像；已归档/过期条目不会被重新生成；新条目带 `evidence` 与来源工作区。
- 触发：
  - 插件启动后约 8 秒、每 2 分钟检查一次是否到期；`agent/created` 新会话时也会尝试（遵守间隔）；
  - 面板切换项目时客户端会请求一次 `maybeSynthesizeProfile`（遵守间隔与记录数门槛）；
  - 「用户画像」页「总结全部工作区画像」与「自动进化」页同名按钮可立即执行（`force`，跳过间隔与最少记录数）；
  - 自动条件：`profileSynthesis=true`、距上次尝试 ≥ `profileSynthesisIntervalMinutes`（默认 30 分钟）、工作区记录总数 ≥ `profileSynthesisMinRecords`（默认 4）、模型可用。
- 失败处理：无模型/超时/非法 JSON 不修改画像，只更新尝试时间并记录日志（非法 JSON 的日志包含 finish 状态与字符数）；`callSmartModel` 对截断输出返回 `finishKind=max-tokens`。输出预算 5000 tokens、最多 12 条，避免长输出被截断。
- 自动运行结果写入操作日志（「进化」）；画像更新后立即重建系统提示摘要。**隐私提示**：开启后会把各工作区的记忆/知识摘录（含用户原话）发送给所选模型 provider；不需要时可在「自动进化」页关闭。

---

## 5. 检索评分

`src/search.js`：

```
keyword = Σ(字段权重 × 词权重 × min(出现次数,4))     归一化为 score/(score+8)
          字段权重：title 6 · keywords 5 · tags 4 · summary 2.5 · body 1
cosine  = 查询与文档词向量的余弦相似度
lexical = keyword × 0.65 + cosine × 0.35     （semanticMatch 关闭时只有 keyword）
vector  = 可选：查询与记录的 embedding 余弦（0–1，见 4.9）
final   = vector 可用时 lexical × (1 − embeddingWeight) + vector × embeddingWeight，否则 lexical
```

中文按二元词（bigram）切分，单字查询降权 0.5；拉丁词按词边界切分。

**详细结果展示（1.7.0）**：检索结果不再只给一行摘要，而是生成 `detail` 片段——摘要 + 去掉 frontmatter 的正文，围绕命中密度最高的窗口展开（默认 `searchDetailChars=1200` 字，可在配置页或检索面板调整到 300–4000），并高亮命中词。检索面板用独立滚动框展示详情；`obsidian_memory` 工具的 `search` action 也会返回同一段详细正文。

> 默认是**纯离线词法检索**（字段加权 + 词频余弦），不需要任何模型。开启可选的 embedding 端点后，向量相似度会参与排序；向量检索只在配置的 endpoint 可达时生效，失败自动回退词法。结果条目带 `vectorScore` / `usedVector` 供 UI 与调试使用。

### 5.1 筛选与跨项目检索

- 检索面板支持：关键词（可留空）、库勾选、标签多选（需全部命中）、更新时间 from/to、包含已归档/过期、包含待确认提案、全部项目。
- 空查询 + 筛选条件可直接浏览，结果按更新时间倒序；带关键词时按评分倒序。结果条数受 `maxResults` 限制。
- `scope: 'all'`（面板「检索全部项目」）会跨所有项目检索知识与记忆，结果带上项目名；画像库始终全局。设置项 `crossProjectSearch` 只作为面板开关的默认值。
- `search` 服务参数：`{ query, libraries, tags, from, to, scope, includeArchived, includeCandidates, projectId, limit }`。

### 5.2 标签管理

- 「管理」页的标签管理列出画像库与当前项目的标签计数；可切换「全部项目」，支持**重命名**（目标已存在时自动合并并去重）或**删除**（只从记录移除标签，不删记录）；归档与候选记录也会一并处理。
- `renameTag` / `removeTag` 作用于画像库 + 当前项目的知识/记忆（包含归档与候选），并写操作日志；画像变化后会刷新提示摘要。
- 标签匹配大小写不敏感；批量操作经 `writeRecord` 保留未修改的 frontmatter 字段。

---

## 6. 配置

### 6.1 Loader 配置（`cordis.patch.yml` 的 `obsidian-memory` 行）

| 字段 | 默认 | 说明 |
|---|---|---|
| `vaultRoot` | `''` | Obsidian 库根目录绝对路径；为空时面板提示先配置 |
| `storageDir` | `dsh-memory` | 库内相对目录名（可含子目录，禁止 `..` 与盘符） |

面板「配置」页通过 Harness 的配置编辑器（`ctx.configEditor.edit`）写回这两项。它们是普通配置字段，保存后插件会重启以重建状态——面板会提示这一点。等价的直接做法是编辑 `cordis.patch.yml`。

### 6.2 运行时设置（`<storage>/settings.json`，改完即生效）

| 字段 | 默认 | 说明 |
|---|---|---|
| `recall.profile` / `.knowledge` / `.memory` | `true` | 三个库各自是否允许召回 |
| `autoProfileInjection` | `true` | 是否把画像摘要放进系统提示 |
| `profilePromptBudget` | `900` | 画像摘要字数上限（120–6000） |
| `crossProjectSearch` | `false` | 知识与记忆是否跨项目检索 |
| `writeConfirm` | `true` | 写入是否需要二次确认（面板与工具都遵守） |
| `semanticMatch` | `true` | 是否把余弦相似度计入排序 |
| `maxResults` | `8` | 每次召回的条数（1–50） |
| `searchDetailChars` | `1200` | 检索结果详细正文展示字数（300–4000） |
| `activeProjectId` | `''` | 面板当前项目 |
| `autoCapture` | `true` | 自动把结束的对话回合写入项目记忆库 |
| `autoCaptureMinChars` | `24` | 用户+助手文本合并长度低于该值不记录 |
| `autoEvolve` | `true` | 捕获后执行进化：相似合并 + 偏好提取 + 提案检查 |
| `autoProfileEvolution` | `true` | 自动从偏好句更新画像库 |
| `autoKnowledgePromotion` | `true` | 把重复/常被召回的记忆生成为知识提案；生效需采纳 |
| `promotionThreshold` | `3` | `occurrences` 或 `uses` 达到该值才生成提案（1–50） |
| `mergeThreshold` | `0.55` | 记忆合并阈值（0.3–0.95） |
| `captureMaxChars` | `4000` | 单条自动记忆正文字符预算（400–20000） |
| `autoProjectByWorkspace` | `true` | 无当前项目时按工作目录自动创建项目 |
| `smartEvolution` | `true` | 开启模型辅助提炼；失败回退离线抽取式 |
| `smartProvider` | `''` | 智能进化的模型 provider；两项都空时使用当前默认模型 |
| `smartModel` | `''` | 智能进化的模型名；与 provider 一起留空时使用默认模型 |
| `autoRecall` | `true` | 每轮自动把相关项目知识/记忆注入系统提示 |
| `autoRecallKnowledge` | `true` | 自动召回知识库 |
| `autoRecallMemory` | `true` | 自动召回项目记忆 |
| `autoRecallMinScore` | `0.25` | 自动召回最低相关度（0–1） |
| `autoRecallLimit` | `3` | 自动召回每库条数（1–20） |
| `autoRecallMaxChars` | `1200` | 自动召回注入文本上限（200–6000） |
| `indexPage` | `true` | 自动维护 `index.md` 首页索引 |
| `uiLanguage` | `'zh'` | 面板自动同步的界面语言（`zh` / `en`）；决定新生成数据、日志、提示与召回文本语言 |
| `profileSynthesis` | `true` | 开启模型跨工作区总结用户画像 |
| `profileSynthesisIntervalMinutes` | `30` | 自动总结最小间隔（1–1440 分钟） |
| `profileSynthesisMinRecords` | `4` | 自动总结所需的最少工作区记录数（1–50） |
| `profileSynthesisMaxRecords` | `60` | 单次送入模型的记录上限（10–200） |
| `profileSynthesisAt` | `''` | 上次成功总结时间（内部字段） |
| `profileSynthesisAttemptAt` | `''` | 上次尝试时间；用于间隔与失败退避（内部字段） |
| `embeddingEnabled` | `false` | 是否启用可选向量检索（还需填写 Base URL 与模型） |
| `embeddingBaseUrl` | `''` | OpenAI 兼容 API 根地址，如 `http://127.0.0.1:11434/v1`；自动拼 `/embeddings` |
| `embeddingModel` | `''` | 嵌入模型名，如 `nomic-embed-text`、`text-embedding-3-small` |
| `embeddingApiKey` | `''` | 嵌入接口 API Key；留空则读环境变量 `DSH_OBSIDIAN_MEMORY_EMBEDDING_API_KEY`；明文存于 settings.json |
| `embeddingWeight` | `0.5` | 向量相似度在最终分数中的权重（0–1） |
| `embeddingTimeoutMs` | `8000` | 单次嵌入请求超时（1000–60000） |

---

## 7. 使用说明

1. **安装**：Plugin Manager → Add plugin → 选择本目录；或由 agent 用 `plugin_manager install_bundle` 安装。启用后左侧栏出现图标。
2. **配置库路径**：点图标 → 「配置」→ 「选择目录」挑 vault 根目录（或手动填绝对路径）→ 「保存路径配置」→ 插件重启后点「刷新」。
3. **建项目**：「项目管理」→ 填名称/说明 → 新建；新项目自动成为当前项目。可切换、归档、删除（删除进 `.trash`）。
4. **写记录**：「当前项目」→ 知识库/记忆库 → 新增 → 保存。第一次保存会弹出确认卡片（标题/摘要/标签/路径/字数），确认后才写入。
5. **召回与注入**：「当前项目」→ 召回预览 → 输入问题、选自动或强制某个库 → 「预览召回结果」。满意后按「注入上下文」，文本会进入你最近活跃会话的下一轮请求。
6. **检索**：「当前项目 → 检索」可输入关键词或只设筛选：库勾选、标签多选（全部命中）、更新时间 from/to、包含已归档/过期、包含待确认提案、检索全部项目、结果正文展示字数；结果带高亮片段、详细正文、状态、标签与项目名。
7. **维护**：单条记录可编辑标签、归档/恢复、标记过期、删除（进 `.trash`）；「校验记录」扫描全部受管 Markdown 并列出损坏项；导出/导入单个项目与画像 JSON。
8. **自动进化**：「自动进化」页可开关自动记忆/自动进化/自动画像/**模型自动总结全部工作区画像**/知识提案/按工作目录建项目/智能进化，并设置智能进化模型路由与画像总结间隔/记录门槛；查看并**采纳/忽略**知识提案、查看自动识别/模型总结出的画像与最近的自动记忆/进化日志；「立即扫描一次」先做确定性提案，智能开启时再做一次模型反思。
9. **管理**：「管理」页提供统计概览（项目/画像/知识/记忆/提案计数与各项目明细）、标签管理（重命名合并/删除）、全库备份与恢复（导出全部受管 Markdown + 设置，密钥字段自动清空；导入文件选择 + 二次确认）、Obsidian 首页索引重建。
10. **外部编辑**：在 Obsidian 里改/加 md，Host 监听文件变化（约 4 秒内面板自动刷新，画像摘要随 watcher 更新），也可手动点「刷新」。
11. **自动召回与首页**：配置页可开关「自动召回注入（每轮）」、分库开关、相关度阈值/条数/字数，以及「自动维护 Obsidian 首页索引」；召回命中会出现在系统提示的动态上下文里，`index.md` 会随数据更新自动重写。
12. **向量检索（可选）**：配置页「向量检索（可选）」填入 OpenAI 兼容 Base URL、嵌入模型与可选 API Key → 勾选启用 → 保存；到「管理」页点「预热/重建嵌入缓存」。之后检索/召回会把向量相似度混入排序，检索面板会显示「本次检索使用了向量相似度」或回退提示；失败不会中断检索。记录在本地按模型缓存，缓存不进入备份。
13. **用户画像总结**：「用户画像」页点「总结全部工作区画像」立即让模型扫描所有项目的记忆（优先使用其中的用户原话）并更新画像；新画像会出现在画像库与系统提示中。之后进入任意项目或新会话，画像都会先注入；自动总结默认开启（30 分钟间隔、至少 4 条记录，新会话/切换项目时也会检查）。你可以在「用户画像」页或「自动进化」页审阅、编辑、归档或删除条目；手动维护的画像不会被模型覆盖。

### 模型侧

工具 `obsidian_memory`：

| action | 用途 |
|---|---|
| `recall` | 按意图召回（`library` 可为 `auto`/`profile`/`knowledge`/`memory`/`all`） |
| `search` | 关键词 + 相似度检索，带路径与相关度 |
| `read` | 读单条记录全文 |
| `list` | 列某个库的记录 |
| `write_knowledge` | 新增知识（两步确认） |
| `append_memory` | 追加过程记忆（两步确认） |
| `evolution` | 查看自动记忆/进化开关、待确认知识提案与自动画像 |
| `evolve` | 手动扫描一次，为达到阈值的记忆生成知识提案 |
| `status` | 查看配置与开关状态 |

### 界面语言（中文 / English）

- 面板、侧栏标签、确认弹窗、状态徽标、画像维度、错误提示都跟随 DSH 的「设置 → 通用 → 语言」实时切换，无需刷新页面。
- 字典通过 `ctx.locale.register('obsidianMemory', { zh, en })` 注册，翻译走 `ctx.locale.bind('obsidianMemory')`，并订阅 `ctx.locale.subscribe` 重渲染；中文界面取 `zh` 字典，英语及其它所有宿主语言经回退链取 `en` 字典（插件只内置中英两套，其它语言按英文显示）。
- Host 返回的可枚举状态用代码（如召回跳过原因 `skippedCode`、校验问题形状）交给客户端本地化；内置错误按 `error.code` 映射成当前语言的提示，未知错误回退到 Host 原始消息。
- 数据与日志也跟随界面语言：面板把当前语言同步到 `settings.uiLanguage`，Host 新生成的记录正文、画像、知识提案、操作日志、首页索引、画像提示、召回文本、自动召回上下文与工具输出都按该语言写入；旧数据与旧日志行保持不变，不自动翻译。切换语言后画像摘要与 `index.md` 会立即重建。
- 文件布局、颜色、字号只使用宿主主题变量（`--dsw-alias-*`、`--dsh-content-font-size` 等），深浅色随宿主切换。

---

## 8. 安全与权限

- **越界拒绝**：`vault.resolveInside()` 拒绝绝对路径、盘符、`..`、NUL；`assertRealInside()` 再对最深已存在祖先做 `realpath` 比对，防止符号链接/联接点逃逸。所有读写删移都经过这一层。- **路由鉴权**：面板路由先用 `ctx.connection.requestRejection()` 走 Harness 的 Host/Origin 与浏览器 Cookie 校验，未通过直接 401/403；只在没有 Connection 服务时才退化到自带的 loopback + `Origin`/`Sec-Fetch-Site` 检查。
- **只接受 POST + JSON**，请求体上限 8 MiB。
- **删除不销毁**：记录与项目移动到 `<storage>/.trash/`。
- **画像与工具写入**：工具没有写画像的 action；面板手动写入画像仍需二次确认。自动进化的偏好提取、跨工作区画像总结由设置控制，生成的画像（`source: auto-evolved` / `profile-synthesis`）可在面板审阅、归档或删除。
- **画像总结的数据外发**：开启跨工作区画像总结后，所有工作区的记忆标题/摘要/正文片段（含「用户原话」）、知识背景与已有画像会发送给所选模型 provider 以生成/更新画像；无需或不想外发时可在「自动进化」页关闭 `profileSynthesis`。
- **自动记忆的用户原话**：自动记忆会从会话日志重建当前回合（`session.snapshotEvents()`），因此插件在回合中被重载也不会丢失用户消息；完整内容仍按字符预算截断。
- **读取与编辑安全**（1.7.1）：`saveRecord` 会回读已存记录，`status`/`project`/`facet`/`expires`/`source` 与正文按原值保留——只改标题或标签不会把归档记录改回生效、不会丢掉项目归属、也不会把正文清空；正文未回读完成时前端拒绝保存并给出提示。确认预览会展示正文片段与字符数。
- **宿主设计令牌**：面板只用宿主发布的 `--dsw-alias-*` / `--dsw-radius-*` / `--dsw-elevation-*` 令牌（卡片 `--dsw-alias-card-fill`、主按钮 `--dsw-alias-label-primary-inverted`、警示徽标 `--dsw-alias-state-warn-label`、遮罩 `--dsw-alias-bg-mask-3`、对话框阴影 `--dsw-elevation-panel`），不写死颜色；代码字体用 `--dsh-font-family-code`。
- **目录选择走宿主能力**：「选择目录」调用宿主的 `directoryPicker` 服务（原生系统选择器或应用内浏览），不再依赖未公开的客户端方法；没有可用选择器时给出可操作提示，仍可手动填写绝对路径。
- **降级状态可分辨**：未配置 / vault 不存在 / 存储目录未初始化 / 访问失败分别给出不同文案，并显示 `settingsError` 原文。
- **智能进化的数据外发**：开启智能进化时，本轮的用户消息、助手回复与工具名（以及「立即扫描」时的近期记忆标题/摘要）会发送给所选模型 provider 以生成提炼结果；不需要时请关闭该开关。
- **向量检索的数据外发**：开启向量检索后，查询文本与记录文本（标题/摘要/标签/关键词/正文片段）会发送到配置的嵌入端点；`embeddingApiKey` 明文保存在 `settings.json`，也可留空改用环境变量 `DSH_OBSIDIAN_MEMORY_EMBEDDING_API_KEY`。嵌入缓存是本地文件，可能包含记录的向量表示。
- **嵌入缓存隔离**：`.cache/embeddings.json` 不参与校验、导出备份与面板刷新；缓存写入是静默的，watcher 会忽略 `.cache/` 事件。清理缓存文件即可强制重建。
- **备份不含密钥**（1.7.2）：全库备份会读取 `settings.json` 写入 bundle，但**密钥类字段（如 `embeddingApiKey`）会被清空**后才写入备份，返回 `redactedSecrets` 计数并记录日志；恢复时若备份中的密钥为空，则**保留本机已存的密钥**，不会清空本地配置。`settings.json` 本身仍保存在你的 Obsidian 库内，不要把 `settings.json` 手动上传到公开位置；`.cache/` 同样不进入备份。

---

## 9. 开发与测试

```powershell
# Host 冒烟测试（任意 Node 18+；测试只用 Node 内置模块）
node test\smoke.mjs
```

覆盖：模块加载、`client.js` 语法、JSON 资源、目录布局、设置往返、项目 CRUD、画像/知识/记忆写入与二次确认、三库意图路由、强制库、检索高亮、外部编辑可见、frontmatter 校验（含损坏文件上报）、项目导出/导入、删除进回收站、四类路径逃逸、操作日志、未配置降级；以及自动记忆（捕获、去重、相似合并、续记、工作目录自动建项目）、自动进化（偏好画像、重复计数、知识提案、采纳/忽略、召回 usage 计数）和 `session/event` 监听接线（忽略插件注入上下文与子代理会话，回合中重载后从 `session.snapshotEvents()` 恢复用户消息与助手文本）；跨工作区画像总结（两工作区证据、用户原话/手动画像保护/归档不回填、更新使用次数、进化页与统计包含该类来源、自动间隔/开关/最少记录/到期执行、英文提示词与系统提示注入）；智能进化（模拟 LLM 流输出、默认模型路由、模型失败回退、反思提案、fenced JSON/未知 facet 容错）；检索筛选（标签、日期、范围、归档）、批量标签重命名/删除、统计、revision 递增、全库备份/恢复与越界拒绝；自动召回（分库召回的开关/阈值、`agent/pre-step` 等待、`systemPrompt.context` 动态上下文、注入消息忽略、释放清理）；首页索引（确定性生成、稳定不重写、校验通过、开关控制）；冷启动时序（路由先于 tools 服务注册、工具随后自动注册；画像总结定时器与 `agent/created` 回调异常隔离）；数据安全与标签范围（同名新记录不覆盖、跨项目标签计数/重命名/删除）；数据与日志语言（英文生成/日志/索引/画像提示/召回文本/工具提示、智能英文提示词、切回中文）；向量检索（模拟 `/embeddings` 路由、鉴权与模型、缓存命中、语义命中排序、recall/autoRecall、校验/备份排除、失败回退、关闭不联网）；界面本地化（`zh`/`en` 字典键一致性、条目非空、`obsidianMemory` 命名空间注册、侧栏标签经语言服务取值）。

`client.js` 是手写的惰性 CJS factory（`window.__ModuleLoader__.load({ id, factory(require) })`），没有构建步骤；浏览器里 `require('react')` 由平台共享模块表提供。

**兼容性**：需要 `webServer`（浏览器载体）、`connection`、`systemPrompt`、`tools`；缺哪个就跳过对应能力，插件仍可激活（例如无 `webServer` 时面板不可用，但工具仍工作）。

---

## 10. 验证记录与已知限制

### 已验证

- 1.7.2 备份安全：`exportAll` 会把 `settings.json` 中的 `embeddingApiKey` 清空后才写入备份并返回 `redactedSecrets` 计数，日志记录「已移除密钥」；`importAll` 在备份密钥为空时保留本机已存密钥，不清空本地配置。测试覆盖 `backup strips the embedding API key` 与 `restore keeps the locally stored API key`。
- Host 端到端冒烟测试 `test/smoke.mjs`：全部断言通过（含自动记忆/进化、智能进化的模拟模型调用与失败回退、筛选检索与详细正文片段、标签管理、全库备份恢复、统计、revision、冷启动时序、同名记录防覆盖、跨项目标签操作、数据/日志语言切换、向量检索模拟端点与回退、跨工作区画像总结、回合中重载捕获恢复、本地化）。
- 1.7.1 审查修复已验证：只改标题/标签时正文与 `status`/`project`/`facet`/`expires` 保持原值（`body-less edit keeps the stored body`）；界面改用宿主设计令牌（卡片 `--dsw-alias-card-fill`、主按钮 `--dsw-alias-label-primary-inverted`、遮罩 `--dsw-alias-bg-mask-3`、阴影 `--dsw-elevation-panel`、代码字体 `--dsh-font-family-code`）；「选择目录」改走宿主 `directoryPicker`；降级状态显示 `settingsError`。面板视觉仍需你在真实界面上确认。
- 详细检索结果（1.7.0）：面板与工具都返回摘要 + 命中正文窗口（`detail`），默认 1200 字，可在配置页/检索面板调整；测试覆盖详细片段生成与 `detailLength` 字数预算。真实面板视觉效果待你打开确认。
- 跨工作区画像总结：测试验证了两工作区证据、用户原话提取、自动画像更新、手动画像不覆盖、归档不回填、来源统计、进化页展示、自动触发间隔/开关/最少记录、强制手动执行、英文提示词、系统提示「先读用户画像」注入。**真实运行中已在当前 vault 触发自动总结并生成 7 条用户导向画像**（17:07，1 个工作区 / 26 条记录）；早期因用户原话缺失而生成的助手导向条目已移入 `.trash` 并重新生成。
- 捕获跨重载恢复：真实会话中本插件的用户消息在插件回合中重载后会丢失；现 `turn/end` 优先从 `session.snapshotEvents()` 重建当前回合，测试覆盖重载后仍带用户原话/助手文本/工具，旧的内存缓冲路径保留。
- 定时器崩溃修复（1.6.x）：画像总结定时器（8 秒启动 kick、每 2 分钟检查）和 `agent/created` 回调统一走不会抛错的 `kickProfileSynthesis()`，并增加了「profile synthesis timer never throws out of the Host」回归测试；真实 Host 曾在 16:31 触发一次模型返回非法 JSON，已安全记录失败并继续运行，第二次成功。崩溃恢复时 profile patch 被安全模式重置，已从 profile 目录里的 `cordis.patch.yml.bak-*` 备份恢复（含 Obsidian 路径与其他插件配置）；恢复后需重新确认 vault 根目录与存储目录。
- 数据与日志语言：测试验证了英文界面下的项目默认文案、自动记忆小节、英文偏好句提取、画像正文与提示、操作日志标题/action/detail、首页索引、召回文本、智能英文提示词与英文候选正文；切回中文后新内容与索引恢复中文。真实面板在宿主切换语言后的联动尚未实测。
- 向量检索使用模拟的 OpenAI 兼容 `/embeddings` 端点验证：base URL 拼装、Bearer 鉴权、模型字段、记录/查询批量嵌入、`.cache/embeddings.json` 缓存命中、纯语义命中排序、recall/autoRecall 复用、缓存不参与校验与备份、HTTP 500 回退词法、关闭后不发起网络请求。**尚未接入真实嵌入服务验证**维度/质量/延迟。
- 智能进化使用 DSH 的 `ctx.llm.stream({ provider, model, system, messages, maxTokens, temperature, signal })` 与 `ctx.agentDefaultModel.currentSelection()`；测试用模拟流验证了调用路由、解析与回退，真实模型调用需在启用后观察。
- DSH 升级到 `0.3.0-rc.2` 后，插件曾出现「工具未注册、面板仍可用」：插件没有声明对 `tools` 服务的依赖，`apply` 时服务可能尚未就绪。现在不再用硬依赖拖住整个 `apply`：HTTP 路由、提示段落、工具等改为在各自服务就绪时注册（每 400ms 重试），工具正常注册且面板路由在冷启动时更早可用；升级后若再遇到类似情况，重新启用一次插件即可。
- 冷启动 405 修复：客户端在 `getState` 等请求遇到 404/405/502/503/504 时自动退避重试（约 15 秒窗口），并在超时后给出本地化的「宿主尚未就绪」提示；原因是 DSH 打开时恢复的面板可能早于 Host 插件完成激活，此时 SPA 回退会对 POST 返回 405。
- 告别 Electron 不支持的 `window.prompt`：确认（归档/过期/删除/标签删除/全库恢复）和标签重命名改为面板内确认/输入模态；项目与画像 JSON 导入改为文件选择；导出失败不再回退原生 prompt，而是显示本地化错误。
- 新建记录防覆盖：当新记录标题/id 与已有文件冲突时自动追加 `-2`、`-3` 后缀，不再静默覆盖同名知识/记忆/画像记录。
- 标签管理新增「作用于全部项目」开关，跨项目重命名/删除；标签概览与操作计数覆盖所有项目。
- 运行时：`obsidian_memory` 工具已注册并在真实 Host 中返回 `status`、`evolution`、`evolve`；未配置时返回可读错误而不是崩溃。
- 界面本地化：冒烟测试用模拟的 Client 上下文执行 `client.js`，验证了 `obsidianMemory` 命名空间注册、`zh`/`en` 字典键完全一致且非空、侧栏标签由语言服务解析；面板组件会随 `locale.subscribe` 重新渲染。
- 自动记忆事件接线由测试覆盖（`turn/end` 触发、注入上下文与子代理被忽略）；真实会话的自动写入在本回合 `turn/end` 后发生，需要在下一轮对话或面板中确认写入结果。
- 自动召回由测试覆盖：真实服务的 `autoRecall` 分库返回与各开关/阈值；接线的 `session/event → autoRecall → agent/pre-step 等待 → systemPrompt.context` 流程与释放清理。真实运行中已观察到下一轮对话的系统提示出现自动召回分节（当前为中文界面）。
- 首页索引由测试覆盖：生成、确定性（第二次不重写）、校验通过、开关行为；真实加载后 1.5 秒会先生成一次。
- 自动召回上下文注册为 `systemPrompt.context('obsidian-memory:auto-recall', order 45)`；`systemPrompt.context` 在运行时会话中可正常注册（模拟测试）。
- 面板路由：`POST /obsidian-memory/api` 对未鉴权请求返回 **401**（路由存在且复用 Harness 的浏览器鉴权）。
- 客户端注册：`sidebar.panellist` 的 `obsidian-memory`（order 40）与 `main` 的 `obsidian-memory` 键均为 `active`，且在强制重载客户端模块后仍然注册成功（说明最终版 bundle 可正常求值）。

### 未验证

- **面板的可视化效果没有验证**：本会话没有浏览器控制，无法截图或断言渲染像素。布局、间距、浅/深色对比是按主题令牌与宿主组件写法推断的。
- **面板内模态的键盘交互未做浏览器自动化测试**：Tab 焦点陷阱、堆叠模态的 Escape/Tab 处理、导入文件选择器均按实现推断，需要实际使用确认。
- **新导入流程的状态提示未验证**：项目/画像导入已改为文件选择，成功后列表刷新；失败会 toast，但未做真实文件选择交互验证。
- **真实嵌入服务未验证**：向量检索只对模拟 `/embeddings` 端点测试过；真实模型的维度、批量限制、超时与语义质量需要配置后实测。
- **界面语言与数据语言联动未做真实 UI 切换验证**：测试直接调用 `setUiLanguage` 验证 Host 行为；面板同步 `uiLanguage` 的流程按实现推断。
- 未在 headless / ACP 部署中运行（面板依赖 Web 载体的 HTTP 路由与 Cookie 鉴权）。

### 已知限制

- 默认检索是「字段加权关键词 + 词频余弦相似度」，纯离线、不需要模型；可选 embedding 检索需要外部 OpenAI 兼容端点，默认关闭。未启用或端点失败时，同义改写仍弱于真正的向量检索。
- 向量检索的限制：首次检索/预热会把缺失记录文本发送到嵌入端点（按 32 条/批），记录多时耗时/费用随条数增长；缓存不包含在备份里，换模型会全部重算；只缓存最多 800 条（按最近使用保留）；非 0–1 的向量或维度不一致会按失败回退；查询与记录文本会外发（见第 8 节）。
- 自动记忆是**抽取式**的：保存用户输入、助手最终文本和工具名，不做模型摘要；很长或含有大量代码粘贴的回合会按字符预算截断（默认 4000 字）。
- 跨工作区画像总结默认开启：每次实际运行会调用当前默认模型或 `smartProvider/smartModel`，把各工作区的记忆/知识摘录（含用户原话）发给模型，产生额外 token 消耗与隐私外发；间隔默认 30 分钟、最少 4 条记录，可用 `profileSynthesis` 关闭或调整间隔/上限。「用户画像」/「自动进化」页可手动强制总结（跳过间隔与门槛）。
- 画像总结依赖模型推断：早期记忆若缺少用户原话（例如插件在回合中被重载且宿主无会话快照），模型可能把助手行为误当用户特征。当前实现已强化提示词（只以用户原话为主要证据、禁止把助手代码风格/流程当画像）与捕获日志重建；仍建议把自动画像当作草稿审阅，必要时归档/删除。
- 画像总结只自动更新 `source` 为 `auto-evolved` / `profile-synthesis` 的激活条目；手动画像只做匹配跳过、不覆盖；已归档/过期画像不会被重新生成。模型重述已有条目不一定会完美匹配，可能新增近似条目，需要人工合并/归档。
- 画像总结失败只更新 `profileSynthesisAttemptAt` 并写日志；失败后默认要等到下一个间隔才自动重试，可点手动按钮立即重试。
- 自动记忆在每轮结束后异步写入；若会话被中止/出错，已完成的轮次仍可能留下记录（`forked` 跳过）。捕获优先从会话日志重建当前回合，因此插件在回合中重载不再丢失用户原话；若宿主不提供 `session.snapshotEvents()` 才退回内存缓冲。
- 自动项目归属：当前项目优先；没有当前项目时按会话工作目录（`header.cwd`）匹配/创建项目。不同目录同名时会采用带后缀的新项目；项目很多时目录扫描会变慢。
- 建议将 `autoCapture`、`autoEvolve`、`autoProfileEvolution` 视为可审阅的自动草稿，而不是最终事实；重要内容仍建议人工整理。
- 面板「注入上下文」需要活跃会话；无活跃会话时明确报错，不会静默丢弃。
- 画像摘要靠写入钩子 + 30 秒轮询刷新，不是文件监听。
- 标签管理：概览只统计生效记录；重命名/删除作用于画像库 + 当前项目（可切换全部项目，含归档与候选）；不支持一次性清理 `.trash` 中的旧标签。
- 界面只内置中文和英文两套字典；其它宿主语言会按英文显示。数据/日志语言跟随界面（Host 新写入内容），但**旧记录与旧日志行不会自动翻译**；智能进化模型输出也可能不完全遵守提示词的语言要求。`obsidian_memory` 的工具说明（schema 描述）仍为中文技术说明，不随界面语言切换；其返回内容会跟随语言。
- 智能进化默认开启：每轮自动记忆会调用当前默认模型，产生额外 token 消耗；模型不可用/超时/非法 JSON 会回退到离线抽取式（最长等待 45 秒，异步进行）。自动提取或模型生成的画像/知识都建议视作草稿，知识必须人工采纳才生效。
- 自动召回默认开启：每轮用户消息后会做本地检索，可能把相关的项目知识/记忆（最多 1200 字）放进系统提示；`autoRecallMinScore` 过高会召回不到，过低会增加无关上下文。自动召回只覆盖知识库与记忆库，画像仍由系统提示的画像摘要负责；`agent/pre-step` 最多等待 3 秒，超时则本轮不注入。启用向量检索时，首次向量计算可能超过该等待窗口，建议先在管理页预热缓存。
- 首页索引 `index.md` 是自动生成文件，手动编辑会被覆盖；可在配置页关闭 `indexPage` 或手动重建。
- 全库恢复是**合并覆盖**：写入备份中的所有文件并覆盖同路径文件，但不删除备份中不存在的现有记录；备份包含 `logs/` 与设置（不含 `.trash/`）。
- 外部改动监听依赖 `fs.watch({ recursive: true })`；目录不存在时会每 5 秒重试，极端情况下可能漏掉事件，可用手动「刷新」。
- 筛选的多个标签是「全部命中」语义；检索条数仍受 `maxResults` 限制。
- 面板已实现模态焦点陷阱、堆叠模态的 Escape/Tab 只作用于最上层、toast 的 `aria-live`；仍未做完整读屏器/对比度评审。
