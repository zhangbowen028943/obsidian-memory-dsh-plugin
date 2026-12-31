/**
 * Browser half: the sidebar entry and the management panel.
 *
 * The panel never touches the filesystem. Every operation is one POST to the
 * Host route `/obsidian-memory/api`, which authenticates the request with the
 * page's own browser cookie before dispatching.
 */

window.__ModuleLoader__.load({
  id: '@local/obsidian-memory',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const PANEL_ID = 'obsidian-memory'
    const API_PATH = '/obsidian-memory/api'
    const PanelSymbol = Symbol.for('dsh.obsidianMemory.Panel')

    function renderPanel(ctx, translate) {
      return h(Panel, { ctx, translate })
    }
    renderPanel[PanelSymbol] = Panel
    renderPanel[PanelSymbol] = Panel

    /* ------------------------------------------------------------------ */
    /* API client                                                          */
    /* ------------------------------------------------------------------ */

    /**
     * Resolves the Host route against the page's own origin. A Desktop page
     * served from `file://` carries its owned Host origin in
     * `__DSH_TRANSPORT__.streamBaseUrl`, which is the documented way to reach
     * the Host from such a page.
     */
    function apiUrl() {
      try {
        if (location.protocol === 'file:') {
          const transport = window.__DSH_TRANSPORT__
          const base = transport && transport.streamBaseUrl
          if (base) return new URL(API_PATH, base).href
        }
      } catch {
        /* fall through to the relative URL */
      }
      return API_PATH
    }

    /** Statuses that mean "the Host route is not mounted yet", not a real failure. */
    const RETRYABLE_HTTP_STATUS = new Set([404, 405, 502, 503, 504])
    const STARTUP_RETRY_DELAYS = [250, 500, 1000, 2000, 3000, 4000, 4000]

    function sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms))
    }

    async function call(method, params) {
      let response = null
      for (let attempt = 0; ; attempt += 1) {
        response = await fetch(apiUrl(), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ method, params: params || {} }),
        })
        if (RETRYABLE_HTTP_STATUS.has(response.status) && attempt < STARTUP_RETRY_DELAYS.length) {
          // On a cold DSH start the Client panel can render (restored layout)
          // before the Host plugin has registered its route; the SPA fallback
          // then answers POST with 405. Wait for the Host half instead of
          // surfacing a startup-only error.
          await sleep(STARTUP_RETRY_DELAYS[attempt])
          continue
        }
        break
      }
      if (!response.ok) {
        const status = response.status
        const unauthorized = status === 401 || status === 403
        const error = new Error(
          unauthorized
            ? 'Request was not accepted by the Harness browser check; reload the page and retry'
            : `Host returned HTTP ${status}`,
        )
        error.code = RETRYABLE_HTTP_STATUS.has(status) ? 'NOT_READY' : unauthorized ? 'UNAUTHORIZED' : 'HTTP_ERROR'
        throw error
      }
      const payload = await response.json()
      if (!payload || payload.ok !== true) {
        const error = new Error(payload?.error || 'Request failed')
        error.code = payload?.code || 'ERROR'
        throw error
      }
      return payload.data
    }

    /* ------------------------------------------------------------------ */
    /* Strings                                                             */
    /* ------------------------------------------------------------------ */

    const STRINGS = {
      zh: {
        title: 'Obsidian 记忆库',
        subtitle: '三库本地离线记忆 · Markdown 即数据源',
        tabProfile: '用户画像',
        tabProjects: '项目管理',
        tabProject: '当前项目',
        tabSettings: '配置',
        tabLogs: '操作日志',
        tabEvolution: '自动进化',
        refresh: '刷新',
        loading: '加载中…',
        notConfigured: '尚未配置 Obsidian 库路径',
        notConfiguredHint: '在下面的“库路径”里选择 vault 根目录后保存即可开始使用。',
        vaultMissing: 'vault 根目录不存在',
        vaultMissingHint: '配置里的路径找不到目录。请重新选择，或先在 Obsidian 里创建该库。',
        needsInit: '存储目录尚未初始化',
        needsInitHint: 'vault 存在，但插件自己的存储目录还没建出来。点“初始化目录结构”即可。',
        layoutError: '存储目录无法访问',
        layoutErrorHint: '可能是权限或磁盘问题。详细信息见下方状态栏，修正后再试。',
        newProfile: '新建画像',
        newProject: '新建项目',
        save: '保存',
        cancel: '取消',
        close: '关闭',
        confirm: '确认',
        edit: '编辑',
        archive: '归档',
        restore: '恢复',
        remove: '删除',
        expire: '标记过期',
        exportJson: '导出 JSON',
        importJson: '导入 JSON',
        knowledge: '项目知识库',
        memory: '项目记忆库',
        profile: '用户画像',
        search: '检索',
        recall: '召回预览',
        inject: '注入上下文',
        validate: '校验记录',
        titleField: '标题',
        summaryField: '摘要',
        tagsField: '标签（逗号分隔）',
        keywordsField: '触发关键词（逗号分隔）',
        bodyField: '正文（Markdown）',
        facetField: '画像维度',
        projectName: '项目名称',
        projectDesc: '项目说明',
        empty: '暂无记录',
        emptyHint: '新增一条记录，或先切换/创建项目。',
        noMatch: '没有匹配的记录（可放宽筛选、勾选「包含已归档/过期」或清空筛选）',
        confirmDelete: '删除会把文件移入 .trash 目录。确认继续？',
        confirmExpire: '标记过期后该记录不再出现在默认列表和召回里。确认继续？',
        confirmStatusChange: '确认更改这条记录的状态？',
        confirmRenameTag: '确认重命名标签？',
        bodyNotLoaded: '正文尚未读取完成，已阻止保存以免覆盖原内容。请刷新后重试。',
        bodyPreview: '正文预览',
        characters: '字符数',
        pathField: '路径',
        saved: '已保存',
        injected: '已注入到当前活跃会话',
        noAgent: '当前没有活跃会话可注入。先在对话里发一条消息再回来。',
        archived: '已归档',
        active: '使用中',
        current: '当前',
        switchProject: '设为当前项目',
        crossProject: '跨项目检索',
        autoProfile: '自动注入画像',
        writeConfirmSwitch: '写入需二次确认',
        semantic: '相似度加权',
        maxResults: '每次召回条数',
        promptBudget: '画像注入字数上限',
        storageDir: '存储目录名',
        vaultRoot: 'Obsidian 库根目录',
        pickDir: '选择目录',
        browseFolders: '浏览文件夹',
        browseEmpty: '没有可浏览的文件夹',
        useFolder: '使用此目录',
        saveConfig: '保存路径配置',
        initDir: '初始化目录结构',
        loadFailed: '加载失败',
        noProject: '还没有项目',
        noProjectHint: '在“项目管理”里新建一个项目；知识库与记忆库都归属于项目。画像与检索不依赖项目。',
        logsEmpty: '还没有操作记录',
        resultCount: '共',
        intent: '意图判断',
        forceLibrary: '强制库',
        auto: '自动判断',
        all: '全部（分库列出）',
        preview: '预览召回结果',
        selectHint: '从左侧选择一条记录开始编辑，或点上方“新增”。',
        recallHint: '输入问题后点“预览召回结果”。三个库分节返回，不会混合。',
        settingsTitle: '触发与召回策略',
        statusTitle: '状态',
        validateResult: '扫描完成',
        settingsSaved: '设置已保存',
        configSaved: '路径配置已保存，插件会重启以重建状态',
        includeArchived: '包含已归档/过期',
        injectedText: '将注入的完整文本（只读）',
        damaged: '损坏',
        selectAll: '全部库',
        evolutionPolicy: '自动记忆与进化',
        evolutionNote:
          '自动记忆：每轮对话结束后写入项目记忆库，相似主题自动合并并累加出现次数。自动进化：从你明确说出的偏好句提取画像；重复出现或被召回的记忆会生成知识提案，只有你在下方采纳后才会进入知识库并参与召回。',
        autoCapture: '自动记忆对话回合',
        autoEvolve: '自动进化（合并 + 提取）',
        autoProfileEvolution: '自动提取偏好到画像',
        profileSynthesis: '模型自动总结全部工作区画像',
        profileSynthesisNote:
          '开启后，模型会定期读取所有工作区的知识与记忆，跨项目推断并更新稳定的用户偏好与工作习惯（默认每 30 分钟检查一次，数据不足时跳过）。画像全局生效，进入任意项目或新会话时都会先注入系统提示。',
        profileSynthesisInterval: '自动总结间隔（分钟）',
        profileSynthesisMinRecords: '自动总结最少记录数',
        profileSynthesisMaxRecords: '单次送入模型的记录上限',
        synthesizeProfile: '总结全部工作区画像',
        synthesizeProfileHint: '模型只基于现有知识与记忆推断，不会改写你手动维护的画像条目；归档的画像不会被重新生成。',
        profileSynthesized: '画像总结完成',
        profileSynthesisSkipped: '暂无可总结的工作区记录',
        profileSynthesisRunning: '画像总结正在进行中',
        profileSynthesisFailed: '画像总结失败',
        autoKnowledgePromotion: '生成知识提案',
        autoProjectByWorkspace: '无当前项目时按工作目录自动建项目',
        evolveNow: '立即扫描一次',
        evolveRan: '扫描完成',
        pendingProposals: '待确认的知识提案',
        noProposals: '暂无待确认提案。',
        accept: '采纳',
        reject: '忽略',
        proposalAccepted: '提案已采纳，已进入知识库',
        proposalRejected: '提案已忽略',
        autoProfileTitle: '模型识别与总结的画像',
        noAutoProfile: '暂无自动画像。',
        recentEvolution: '最近的自动记忆与进化',
        evolutionEmpty: '还没有自动记忆记录。',
        profileNote: '画像全局唯一，切换项目/工作区不会清空；进入任意项目或新会话时，画像会先注入系统提示。手动更新画像需要你确认；开启「自动提取偏好到画像」或「模型自动总结全部工作区画像」后，模型会把你明确说出的偏好与跨工作区总结出的稳定特征加入画像，可在「自动进化」页查看或在本页审阅、归档、删除。',
        storageNote: '固定结构：<vault>/<存储目录>/user-profile/、projects/{项目ID}/knowledge/、projects/{项目ID}/record/。插件只在该目录内读写，越界路径会被拒绝。',
        recallResultFor: '本次结果对应的问题',
        newKnowledge: '新增知识',
        newMemory: '新增记忆',
        sidebarLabel: 'Obsidian 记忆库',
        profileExampleHint: '例如：思考习惯、喜欢的代码风格、沟通偏好、忌讳与边界。',
        confirmProfileTitle: '画像更新需要你确认',
        confirmKnowledgeTitle: '确认加入项目知识库',
        confirmMemoryTitle: '确认写入项目记忆库',
        recallToggle: '召回',
        statusOn: '开',
        statusOff: '关',
        statusActive: '使用中',
        statusArchived: '已归档',
        statusExpired: '已过期',
        statusCandidate: '待确认提案',
        autoEvolved: '自动提取',
        synthesizedBadge: '模型总结',
        layoutLabel: '布局',
        liveAgents: '活跃会话',
        importFailed: '导入失败',
        exportFailed: '导出失败：当前环境无法创建下载文件',
        tagScopeAll: '标签管理作用于全部项目',
        skippedRecallOff: '该库的召回已关闭',
        skippedNoProject: '尚未选择项目',
        problemMissingFrontmatter: '缺少 frontmatter',
        problemMissingField: '缺少字段',
        problemBadDate: '不是可解析的时间',
        problemUnterminated: 'frontmatter 未闭合',
        problemSyntax: 'frontmatter 语法错误',
        problemLine: '第',
        problemReadError: '读取失败',
        err_NOT_CONFIGURED: '尚未配置 Obsidian 库路径。请先在配置页选择 vault 根目录。',
        err_VAULT_MISSING: '配置的 vault 根目录不存在或不是目录。',
        err_INVALID_VAULT: 'vault 根目录必须是绝对路径。',
        err_NOT_INITIALIZED: '存储目录尚未创建，请先初始化目录结构。',
        err_INVALID_STORAGE_DIR: '存储目录必须是 vault 内的合法相对路径。',
        err_INVALID_PATH: '不允许使用该路径。',
        err_PATH_ESCAPE: '路径越界：插件只允许读写配置的存储目录。',
        err_NO_PROJECT: '请先选择或创建项目。',
        err_PROJECT_NOT_FOUND: '项目不存在。',
        err_INVALID_PROJECT: '项目名称无效。',
        err_INVALID_PROJECT_ID: '项目 ID 不合法。',
        err_UNKNOWN_LIBRARY: '未知的库。',
        err_UNKNOWN_METHOD: '未知的操作。',
        err_INVALID_STATUS: '该操作不适用于当前记录状态。',
        err_CONFIG_UNAVAILABLE: '当前环境无法保存插件配置，请直接编辑 cordis.patch.yml。',
        err_INVALID_INPUT: '输入无效。',
        err_NO_LIVE_AGENT: '当前没有活跃会话可注入。',
        err_UNSUPPORTED: '当前 Harness 版本不支持该能力。',
        err_INVALID_RECORD: '记录缺少必要字段。',
        err_ID_CONFLICT: '同名记录已存在。',
        err_FS_ERROR: '读写存储目录失败。',
        err_NOT_FOUND: '文件不存在。',
        err_INVALID_IMPORT: '导入文件格式不正确。',
        err_ERROR: '操作失败。',
        err_NOT_READY: '插件宿主尚未就绪或没有响应，请稍候点击“刷新”重试。',
        err_UNAUTHORIZED: '请求未通过 Harness 浏览器鉴权，请刷新页面后重试。',
        facetThinking: '思考习惯',
        facetCodeStyle: '代码风格',
        facetPacing: '学习节奏',
        facetTaboo: '忌讳与边界',
        facetDocFormat: '文档格式偏好',
        facetStrength: '擅长方向',
        facetWeakness: '薄弱方向',
        facetCommunication: '沟通偏好',
        facetOutput: '输出形式偏好',
        facetPreference: '自动识别的偏好',
        tabManage: '管理',
        searchHint: '可只填筛选条件浏览；多个标签需全部命中。结果默认展示详细摘要与命中正文。',
        resultDetailLength: '结果正文展示字数',
        resultDetailLengthHint: '检索结果会展示摘要与命中正文片段；调大可一次看更多内容，调小可让列表更紧凑。',
        tagFilter: '标签筛选（全部命中）',
        dateFrom: '更新开始日期',
        dateTo: '更新结束日期',
        scopeAllProjects: '检索全部项目',
        includeCandidates: '包含待确认提案',
        clearFilters: '清空筛选',
        dashboardTitle: '统计概览',
        dashboardNote: '活跃记录计入统计；待确认知识提案单列。',
        statProjects: '项目',
        statActiveProjects: '活跃项目',
        statProfile: '画像条目',
        statAutoProfile: '自动画像',
        statKnowledge: '知识条目',
        statMemory: '记忆条目',
        statCandidates: '待确认提案',
        perProject: '各项目',
        backupTitle: '备份与恢复',
        backupNote: '导出全部受管 Markdown 文件（不含 .trash）和设置；密钥类字段（如 embeddingApiKey）会被清空，不会写入备份文件。导入只覆盖同路径文件，不会删除备份中不存在的现有文件；本地已保存的密钥不会被清空覆盖。',
        exportAll: '导出全库',
        importAll: '导入全库',
        restoreConfirm: '确认导入备份？同路径文件会被覆盖：',
        restoreDone: '全库已恢复',
        backupExported: '全库备份已生成',
        tagManager: '标签管理',
        tagManagerNote: '重命名会合并到已存在的同名标签；删除只移除标签，不删除记录。作用于画像库和当前项目。',
        renameTag: '重命名',
        renameTagPrompt: '新标签名：',
        removeTag: '删除标签',
        removeTagConfirm: '从所有相关记录中移除这个标签？',
        tagRenamed: '标签已重命名',
        tagRemoved: '标签已删除',
        noTags: '暂无标签',
        smartEvolution: '智能进化（模型提炼）',
        smartEvolutionNote: '开启后，每轮自动记忆会调用当前默认模型提炼摘要、偏好与知识提案；调用失败时自动回退到离线抽取式。会产生额外的模型调用。',
        smartProvider: '模型 Provider（留空=当前默认）',
        smartModel: '模型名称（留空=当前默认）',
        smartActiveModel: '当前模型',
        smartModelUnavailable: '模型服务不可用',
        smartScanNote: '「立即扫描」会先做确定性提案，再在开启智能进化时做一次模型反思。',
        smartReflectShort: '智能提案',
        externalRefreshNote: '面板会定期检查外部改动；在 Obsidian 里修改文件后，列表与画像摘要会自动刷新。',
        autoRecall: '自动召回注入（每轮）',
        autoRecallNote: '根据用户消息自动从当前项目的知识/记忆中检索相关记录，按库分节注入系统提示。画像仍由上方画像摘要注入；关闭则只靠工具或面板手动召回。',
        autoRecallKnowledge: '自动召回知识库',
        autoRecallMemory: '自动召回项目记忆',
        autoRecallMinScore: '自动召回最低相关度',
        autoRecallLimit: '自动召回条数（每库）',
        autoRecallMaxChars: '自动召回注入字数上限',
        indexPage: '自动维护 Obsidian 首页索引',
        indexPageNote: '在存储目录生成 index.md，汇总项目、画像与最近更新；手动修改会被覆盖。',
        rebuildIndex: '重建首页索引',
        indexRebuilt: '首页索引已更新',
        indexDisabled: '首页索引已关闭（可在配置页开启）',
        dataLanguageNote:
          '生成的记忆、自动画像、知识提案、操作日志、首页索引、召回文本与画像提示会跟随当前界面语言（中文 / English）；已有旧记录不会被自动翻译。',
        embeddingTitle: '向量检索（可选）',
        embeddingEnable: '启用向量检索',
        embeddingNote:
          '通过 OpenAI 兼容的 /embeddings 接口做语义检索，并与词法得分混合排序；失败时自动回退词法检索。启用后，查询词与记录文本会发送到该端点；API Key 保存在 settings.json（可留空，改用环境变量 DSH_OBSIDIAN_MEMORY_EMBEDDING_API_KEY）。向量缓存位于 .cache/embeddings.json。',
        embeddingBaseUrl: '嵌入接口 Base URL',
        embeddingBaseUrlPlaceholder: '例如 https://api.openai.com/v1 或 http://127.0.0.1:11434/v1',
        embeddingModel: '嵌入模型',
        embeddingApiKey: 'API Key（可选）',
        embeddingApiKeyNote: '密钥明文保存在本机 settings.json，不会进入备份；留空时自动读取环境变量 DSH_OBSIDIAN_MEMORY_EMBEDDING_API_KEY。',
        clearApiKey: '清除本地密钥',
        clearApiKeyConfirm: '清除本机保存的 embeddingApiKey？清除后检索将改用环境变量 DSH_OBSIDIAN_MEMORY_EMBEDDING_API_KEY（若已设置）。',
        apiKeyCleared: '本地密钥已清除',
        embeddingWeight: '向量权重（0–1）',
        embeddingTimeout: '嵌入请求超时（毫秒）',
        embeddingUsed: '本次检索使用了向量相似度',
        embeddingError: '向量检索失败，已回退词法检索',
        embeddingNotConfigured: '已启用向量检索，但 Base URL 或模型未填写；当前按词法检索',
        embeddingRebuild: '预热/重建嵌入缓存',
        embeddingWarmNote:
          '开启向量检索并保存后，可在这里预热全部生效记录的向量缓存；检索与自动召回会复用缓存，首次检索更快。',
        embeddingWarmed: '嵌入缓存已更新',
        embeddingWarmFailed: '嵌入缓存更新失败',
        embeddingDisabled: '向量检索未启用',
        embeddingNotConfiguredShort: '请先填写嵌入接口 Base URL 与模型并保存',
      },
      en: {
        title: 'Obsidian memory libraries',
        subtitle: 'Three local libraries · Markdown is the source of truth',
        tabProfile: 'Profile',
        tabProjects: 'Projects',
        tabProject: 'Current project',
        tabSettings: 'Settings',
        tabLogs: 'Log',
        tabEvolution: 'Evolution',
        refresh: 'Refresh',
        loading: 'Loading…',
        newProfile: 'New profile entry',
        newProject: 'New project',
        save: 'Save',
        cancel: 'Cancel',
        close: 'Close',
        confirm: 'Confirm',
        edit: 'Edit',
        archive: 'Archive',
        restore: 'Restore',
        remove: 'Delete',
        expire: 'Mark expired',
        exportJson: 'Export JSON',
        importJson: 'Import JSON',
        knowledge: 'Project knowledge',
        memory: 'Project memory',
        profile: 'User profile',
        search: 'Search',
        recall: 'Recall preview',
        inject: 'Inject into context',
        validate: 'Validate records',
        titleField: 'Title',
        summaryField: 'Summary',
        tagsField: 'Tags (comma separated)',
        keywordsField: 'Trigger keywords (comma separated)',
        bodyField: 'Body (Markdown)',
        facetField: 'Facet',
        projectName: 'Project name',
        projectDesc: 'Project description',
        empty: 'No records yet',
        emptyHint: 'Add one, or create/switch a project first.',
        noMatch: 'No matching records (try relaxing the filters, enabling "Include archived/expired", or clearing filters)',
        confirmDelete: 'Deleting moves the file into .trash. Continue?',
        confirmExpire: 'An expired record leaves the default lists and recall. Continue?',
        confirmStatusChange: 'Change the status of this record?',
        confirmRenameTag: 'Rename this tag?',
        bodyNotLoaded: 'The stored body has not been read back yet, so saving is blocked to avoid overwriting it. Refresh and retry.',
        bodyPreview: 'Body preview',
        characters: 'Characters',
        pathField: 'Path',
        saved: 'Saved',
        injected: 'Injected into the active session',
        noAgent: 'No active session to inject into. Send one message in the conversation first.',
        archived: 'Archived',
        active: 'Active',
        current: 'Current',
        switchProject: 'Make current',
        crossProject: 'Cross-project search',
        autoProfile: 'Automatic profile injection',
        writeConfirmSwitch: 'Confirm writes',
        semantic: 'Similarity weighting',
        maxResults: 'Results per recall',
        promptBudget: 'Profile injection budget',
        storageDir: 'Storage directory',
        vaultRoot: 'Obsidian vault root',
        pickDir: 'Choose directory',
        browseFolders: 'Browse folders',
        browseEmpty: 'No folders to browse',
        useFolder: 'Use this folder',
        saveConfig: 'Save paths',
        initDir: 'Initialize layout',
        loadFailed: 'Failed to load',
        noProject: 'No project yet',
        noProjectHint: 'Create one under Projects; knowledge and memory belong to a project. Profile and search do not.',
        logsEmpty: 'No operation records yet',
        resultCount: 'total',
        intent: 'Intent',
        forceLibrary: 'Library',
        auto: 'Auto',
        all: 'All (separate sections)',
        preview: 'Preview recall',
        selectHint: 'Pick a record on the left to edit it, or use the add button above.',
        recallHint: 'Ask a question, then press Preview recall. The libraries come back in separate sections.',
        settingsTitle: 'Recall and write policy',
        statusTitle: 'Status',
        validateResult: 'Scan complete',
        settingsSaved: 'Settings saved',
        configSaved: 'Path configuration saved; the plugin restarts to rebuild its state',
        notConfigured: 'Obsidian vault path not configured yet',
        notConfiguredHint: 'Choose the vault root below and save to get started.',
        vaultMissing: 'Vault root does not exist',
        vaultMissingHint: 'The configured path cannot be found. Choose it again, or create the vault in Obsidian first.',
        needsInit: 'Storage directory not initialized',
        needsInitHint: 'The vault exists, but the plugin storage directory has not been created. Click "Initialize directory structure".',
        layoutError: 'Storage directory is inaccessible',
        layoutErrorHint: 'This may be a permissions or disk issue. See the status details below and retry after fixing it.',
        includeArchived: 'Include archived/expired',
        injectedText: 'Full text that will be injected (read only)',
        damaged: 'damaged',
        selectAll: 'All libraries',
        evolutionPolicy: 'Automatic memory and evolution',
        evolutionNote:
          'Auto memory records each finished turn in the project memory library and merges similar topics, counting recurrences. Auto evolution extracts explicit preference sentences into the profile; recurring or often-recalled memories become knowledge proposals that only enter the knowledge library and recall after you accept them below.',
        autoCapture: 'Auto-record conversation turns',
        autoEvolve: 'Auto-evolve (merge + extract)',
        autoProfileEvolution: 'Extract preferences into the profile',
        profileSynthesis: 'Model-synthesized profile across all workspaces',
        profileSynthesisNote:
          'When on, the model periodically reads knowledge and memory from every workspace to infer and update stable preferences and working habits (checked about every 30 minutes; skipped when data is insufficient). The profile is global and is injected into the system prompt first when entering any project or new session.',
        profileSynthesisInterval: 'Synthesis interval (minutes)',
        profileSynthesisMinRecords: 'Minimum records for automatic synthesis',
        profileSynthesisMaxRecords: 'Max records sent to the model',
        synthesizeProfile: 'Summarize profile from all workspaces',
        synthesizeProfileHint: 'The model only infers from existing knowledge and memories; it never rewrites manual profile entries, and archived profile entries are not regenerated.',
        profileSynthesized: 'Profile synthesis complete',
        profileSynthesisSkipped: 'No workspace records to synthesize yet',
        profileSynthesisRunning: 'Profile synthesis is already running',
        profileSynthesisFailed: 'Profile synthesis failed',
        autoKnowledgePromotion: 'Create knowledge proposals',
        autoProjectByWorkspace: 'Create a project per working directory when none is active',
        evolveNow: 'Scan now',
        evolveRan: 'Scan complete',
        pendingProposals: 'Knowledge proposals awaiting review',
        noProposals: 'No pending proposals.',
        accept: 'Accept',
        reject: 'Dismiss',
        proposalAccepted: 'Proposal accepted into the knowledge library',
        proposalRejected: 'Proposal dismissed',
        autoProfileTitle: 'Model-recognized and synthesized profile entries',
        noAutoProfile: 'No automatic profile entries yet.',
        recentEvolution: 'Recent automatic captures and evolution',
        evolutionEmpty: 'No automatic captures yet.',
        profileNote: 'The profile is global and survives project/workspace switches; it is injected first when entering any project or new session. Manual profile edits need your confirmation; with Extract preferences into the profile or Model-synthesized profile across all workspaces enabled, the model adds explicit preferences you state and stable traits synthesized across workspaces. Review, archive, or delete entries here or under Evolution.',
        storageNote: 'Fixed layout: <vault>/<storage>/user-profile/, projects/{id}/knowledge/, projects/{id}/record/. The plugin reads and writes only inside that directory; escaping paths are rejected.',
        recallResultFor: 'Result for',
        newKnowledge: 'New knowledge',
        newMemory: 'New memory',
        sidebarLabel: 'Obsidian memory',
        profileExampleHint: 'For example: thinking habits, preferred code style, communication style, taboos and boundaries.',
        confirmProfileTitle: 'Confirm profile update',
        confirmKnowledgeTitle: 'Add to project knowledge',
        confirmMemoryTitle: 'Write to project memory',
        recallToggle: 'recall',
        statusOn: 'on',
        statusOff: 'off',
        statusActive: 'Active',
        statusArchived: 'Archived',
        statusExpired: 'Expired',
        statusCandidate: 'Pending proposal',
        autoEvolved: 'auto-extracted',
        synthesizedBadge: 'Synthesized',
        layoutLabel: 'Layout',
        liveAgents: 'Live sessions',
        importFailed: 'Import failed',
        exportFailed: 'Export failed: this environment cannot create a download',
        tagScopeAll: 'Manage tags across all projects',
        skippedRecallOff: 'Recall is disabled for this library',
        skippedNoProject: 'No project selected',
        problemMissingFrontmatter: 'Missing frontmatter',
        problemMissingField: 'Missing field',
        problemBadDate: 'Not a parseable time',
        problemUnterminated: 'Unterminated frontmatter',
        problemSyntax: 'Frontmatter syntax error',
        problemLine: 'line',
        problemReadError: 'Read failed',
        err_NOT_CONFIGURED: 'No Obsidian vault is configured. Choose the vault root in Settings first.',
        err_VAULT_MISSING: 'The configured vault root does not exist or is not a directory.',
        err_INVALID_VAULT: 'The vault root must be an absolute path.',
        err_NOT_INITIALIZED: 'The storage directory has not been created. Initialize the layout first.',
        err_INVALID_STORAGE_DIR: 'The storage directory must be a valid relative path inside the vault.',
        err_INVALID_PATH: 'That path is not allowed.',
        err_PATH_ESCAPE: 'Path rejected: the plugin only reads and writes the configured storage directory.',
        err_NO_PROJECT: 'Select or create a project first.',
        err_PROJECT_NOT_FOUND: 'That project does not exist.',
        err_INVALID_PROJECT: 'The project name is not valid.',
        err_INVALID_PROJECT_ID: 'The project ID is not valid.',
        err_UNKNOWN_LIBRARY: 'Unknown library.',
        err_UNKNOWN_METHOD: 'Unknown operation.',
        err_INVALID_STATUS: 'This action does not apply to the record in its current state.',
        err_CONFIG_UNAVAILABLE: 'This environment cannot save plugin configuration; edit cordis.patch.yml instead.',
        err_INVALID_INPUT: 'Invalid input.',
        err_NO_LIVE_AGENT: 'No live session is available to inject into.',
        err_UNSUPPORTED: 'This Harness version does not support that capability.',
        err_INVALID_RECORD: 'The record is missing required fields.',
        err_ID_CONFLICT: 'A record with that id already exists.',
        err_FS_ERROR: 'Reading or writing the storage directory failed.',
        err_NOT_FOUND: 'The file does not exist.',
        err_INVALID_IMPORT: 'The import file has an unexpected format.',
        err_ERROR: 'The operation failed.',
        err_NOT_READY: 'The plugin Host is not ready or is not responding. Wait a moment and press Refresh.',
        err_UNAUTHORIZED: 'The Harness browser check rejected the request; reload the page and retry.',
        facetThinking: 'Thinking habits',
        facetCodeStyle: 'Code style',
        facetPacing: 'Learning pace',
        facetTaboo: 'Taboos and boundaries',
        facetDocFormat: 'Document format',
        facetStrength: 'Strengths',
        facetWeakness: 'Weak spots',
        facetCommunication: 'Communication',
        facetOutput: 'Output format',
        facetPreference: 'Auto-detected preference',
        tabManage: 'Manage',
        searchHint: 'Filters alone are enough to browse; every selected tag must match. Results show detailed summaries and matching body text by default.',
        resultDetailLength: 'Result body characters',
        resultDetailLengthHint: 'Search results show a summary plus matching body text; raise this to see more at once, or lower it for a denser list.',
        tagFilter: 'Tags (all must match)',
        dateFrom: 'Updated from',
        dateTo: 'Updated to',
        scopeAllProjects: 'Search all projects',
        includeCandidates: 'Include pending proposals',
        clearFilters: 'Clear filters',
        dashboardTitle: 'Overview',
        dashboardNote: 'Counts cover active records; pending knowledge proposals are listed separately.',
        statProjects: 'Projects',
        statActiveProjects: 'Active projects',
        statProfile: 'Profile entries',
        statAutoProfile: 'Auto profile',
        statKnowledge: 'Knowledge records',
        statMemory: 'Memory records',
        statCandidates: 'Pending proposals',
        perProject: 'Per project',
        backupTitle: 'Backup and restore',
        backupNote: 'Exports every managed Markdown file (without .trash) and the settings; secret fields such as embeddingApiKey are blanked and never written into the backup. Restoring overwrites same-path files only; existing files absent from the backup are kept, and a locally saved key is never wiped.',
        exportAll: 'Export all',
        importAll: 'Import backup',
        restoreConfirm: 'Restore this backup? Same-path files will be overwritten:',
        restoreDone: 'Library restored',
        backupExported: 'Backup ready',
        tagManager: 'Tag management',
        tagManagerNote: 'Rename merges into an existing tag with the same name; removing a tag keeps the record. Applies to the profile library and the current project.',
        renameTag: 'Rename',
        renameTagPrompt: 'New tag name:',
        removeTag: 'Remove tag',
        removeTagConfirm: 'Remove this tag from every affected record?',
        tagRenamed: 'Tag renamed',
        tagRemoved: 'Tag removed',
        noTags: 'No tags yet',
        smartEvolution: 'Smart evolution (model-assisted)',
        smartEvolutionNote: 'When enabled, each auto-captured turn calls the current default model to extract a summary, preferences, and knowledge proposals; on failure it falls back to the extractive path. This makes extra model calls.',
        smartProvider: 'Model provider (empty = current default)',
        smartModel: 'Model name (empty = current default)',
        smartActiveModel: 'Active model',
        smartModelUnavailable: 'Model service unavailable',
        smartScanNote: 'Scan now runs the deterministic proposals first, then one model reflection when smart evolution is enabled.',
        smartReflectShort: 'smart proposals',
        externalRefreshNote: 'The panel checks for external changes periodically; files edited in Obsidian refresh the lists and the profile digest automatically.',
        autoRecall: 'Automatic recall injection (every turn)',
        autoRecallNote: 'Searches the current project’s knowledge and memory from each user message and injects the matching records, sectioned by library, into the system prompt. The profile keeps its own digest above; when off, recall depends on the tool or the panel.',
        autoRecallKnowledge: 'Auto-recall knowledge',
        autoRecallMemory: 'Auto-recall project memory',
        autoRecallMinScore: 'Auto-recall minimum score',
        autoRecallLimit: 'Auto-recall results per library',
        autoRecallMaxChars: 'Auto-recall injection budget',
        indexPage: 'Maintain Obsidian index page',
        indexPageNote: 'Generates index.md in the storage directory with projects, profile, and recent updates; manual edits are overwritten.',
        rebuildIndex: 'Rebuild index page',
        indexRebuilt: 'Index page updated',
        indexDisabled: 'Index page is disabled (enable it in Settings)',
        dataLanguageNote:
          'Generated memories, auto profiles, knowledge proposals, operation logs, the index page, recall text, and the profile prompt follow the active interface language (Chinese / English). Existing records are not translated retroactively.',
        embeddingTitle: 'Vector retrieval (optional)',
        embeddingEnable: 'Enable vector retrieval',
        embeddingNote:
          'Semantic retrieval through an OpenAI-compatible /embeddings endpoint, blended with the lexical score; failures fall back to lexical search automatically. When enabled, queries and record texts are sent to that endpoint. The API key is stored in settings.json (leave it blank to use DSH_OBSIDIAN_MEMORY_EMBEDDING_API_KEY). Vectors are cached in .cache/embeddings.json.',
        embeddingBaseUrl: 'Embedding base URL',
        embeddingBaseUrlPlaceholder: 'e.g. https://api.openai.com/v1 or http://127.0.0.1:11434/v1',
        embeddingModel: 'Embedding model',
        embeddingApiKey: 'API key (optional)',
        embeddingApiKeyNote: 'The key is stored in plain text in the local settings.json and never enters backups. When left blank, the environment variable DSH_OBSIDIAN_MEMORY_EMBEDDING_API_KEY is used instead.',
        clearApiKey: 'Clear local key',
        clearApiKeyConfirm: 'Clear the locally saved embeddingApiKey? Retrieval will then use DSH_OBSIDIAN_MEMORY_EMBEDDING_API_KEY (if set).',
        apiKeyCleared: 'Local key cleared',
        embeddingWeight: 'Vector weight (0–1)',
        embeddingTimeout: 'Embedding timeout (ms)',
        embeddingUsed: 'Vector similarity contributed to this search',
        embeddingError: 'Vector retrieval failed; fell back to lexical search',
        embeddingNotConfigured: 'Vector retrieval is enabled, but the base URL or model is empty; using lexical search',
        embeddingRebuild: 'Warm/rebuild embedding cache',
        embeddingWarmNote:
          'After enabling vector retrieval and saving, warm the vector cache for all active records here; search and automatic recall then reuse it and the first search is faster.',
        embeddingWarmed: 'Embedding cache updated',
        embeddingWarmFailed: 'Embedding cache update failed',
        embeddingDisabled: 'Vector retrieval is not enabled',
        embeddingNotConfiguredShort: 'Fill in the embedding base URL and model and save first',
      },
    }

    const LOCALE_NAMESPACE = 'obsidianMemory'

    /**
     * The running DSH locale id from the documented LocaleSnapshot (`active`),
     * or '' when the locale service is unavailable. The service contract is
     * `getLocale()` plus `getSnapshot()`/`subscribe` — there is no other id.
     */
    function activeLocaleId(ctx) {
      try {
        const locale = ctx.get('locale')
        let snapshot = null
        if (locale && typeof locale.getLocale === 'function') snapshot = locale.getLocale()
        if (!snapshot && locale && typeof locale.getSnapshot === 'function') snapshot = locale.getSnapshot()
        return String(snapshot?.active ?? '')
      } catch {
        return ''
      }
    }

    /** Chinese for Chinese locales, English for every other locale (and fallback). */
    function pickLanguage(id) {
      const lower = String(id ?? '').toLowerCase()
      return lower === 'zh' || lower.startsWith('zh-') || lower.startsWith('zh_') ? 'zh' : 'en'
    }

    function detectLang(ctx) {
      const id = activeLocaleId(ctx)
      if (id !== '') return pickLanguage(id)
      const nav = typeof navigator !== 'undefined' ? String(navigator.language || '') : ''
      return pickLanguage(nav)
    }

    const FACET_KEYS = {
      thinking: 'facetThinking',
      'code-style': 'facetCodeStyle',
      pacing: 'facetPacing',
      taboo: 'facetTaboo',
      'doc-format': 'facetDocFormat',
      strength: 'facetStrength',
      weakness: 'facetWeakness',
      communication: 'facetCommunication',
      output: 'facetOutput',
      preference: 'facetPreference',
    }

    function facetLabel(id, t) {
      const key = FACET_KEYS[id]
      return (key && t[key]) || id || '—'
    }

    function statusLabel(status, t) {
      if (status === 'active') return t.statusActive
      if (status === 'archived') return t.statusArchived
      if (status === 'expired') return t.statusExpired
      if (status === 'candidate') return t.statusCandidate
      return status || ''
    }

    /** Host validation problems use structured codes; render them in the active language. */
    function localizeProblems(problems, t) {
      return (problems || []).map((item) => {
        const code = typeof item === 'string' ? '' : item?.code || ''
        const field = typeof item === 'string' ? '' : item?.field || ''
        const message = typeof item === 'string' ? item : item?.message || ''
        if (code === 'NO_FRONTMATTER') return t.problemMissingFrontmatter
        if (code === 'UNCLOSED_FRONTMATTER') return t.problemUnterminated
        if (code === 'MISSING_FIELD') return `${t.problemMissingField} ${field}`
        if (code === 'BAD_DATE') return `${field} ${t.problemBadDate}`
        if (code === 'FRONTMATTER_SYNTAX' || code === 'FRONTMATTER_INDENTATION') {
          const line = typeof item === 'string' ? '' : item?.line || ''
          return `${t.problemSyntax}${line ? ` (${t.problemLine} ${line})` : ''}`
        }
        if (code === 'READ_ERROR') return `${t.problemReadError}: ${message}`
        // Legacy string fallback for older callers or custom diagnostics.
        if (message === '缺少 frontmatter') return t.problemMissingFrontmatter
        if (message.startsWith('frontmatter 未闭合')) return t.problemUnterminated
        const missing = /^缺少字段 (.+)$/.exec(message)
        if (missing) return `${t.problemMissingField} ${missing[1]}`
        const badDate = /^(.+) 不是可解析的时间$/.exec(message)
        if (badDate) return `${badDate[1]} ${t.problemBadDate}`
        return message || String(item)
      })
    }

    /** Builds a flat dictionary from the registered locale dictionary, with local fallback. */
    function buildDictionary(lang, translate) {
      const out = {}
      for (const key of Object.keys(STRINGS.en)) {
        let value = ''
        if (typeof translate === 'function') {
          try {
            value = translate(key)
          } catch {
            value = ''
          }
        }
        if (!value || value === key) value = (STRINGS[lang] && STRINGS[lang][key]) || STRINGS.en[key]
        out[key] = value || key
      }
      return out
    }

    /* ------------------------------------------------------------------ */
    /* Styles — colors come only from the theme tokens the host publishes.  */
    /* ------------------------------------------------------------------ */

    const CSS = `
.om-root{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family);font-size:var(--dsh-content-font-size,14px);padding-top:var(--dsh-frame-top-clearance,0px)}
.om-crumb{display:flex;align-items:center;gap:8px;padding:12px 20px 0;font-size:13px;color:var(--dsw-alias-label-tertiary)}
.om-crumb-sep{color:var(--dsw-alias-label-tertiary);opacity:.7}
.om-crumb-current{color:var(--dsw-alias-label-primary);font-weight:600}
.om-header-row{display:flex;align-items:center;gap:12px;padding:10px 20px 12px}
.om-title{display:flex;align-items:center;gap:10px;font-size:20px;font-weight:600;line-height:1.3;letter-spacing:-.015em}
.om-sub{font-size:12px;color:var(--dsw-alias-label-tertiary);margin-top:2px;word-break:break-all}
.om-header-actions{margin-left:auto;display:flex;gap:8px;align-items:center;flex-shrink:0}
.om-icon-btn{padding:6px 10px;font-size:15px;line-height:1}
.om-tabs{display:flex;gap:20px;padding:0 20px;border-bottom:1px solid var(--dsw-alias-border-l1);flex-wrap:wrap}
.om-tab{appearance:none;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);padding:10px 4px 9px;cursor:pointer;font-size:13px;font-weight:500;transition:color .15s ease,border-color .15s ease}
.om-tab:hover{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-border-l3)}
.om-tab[data-active="true"]{color:var(--dsw-alias-label-primary);font-weight:600;border-bottom-color:var(--dsw-alias-state-business-primary)}
.om-body{flex:1;min-height:0;overflow:auto;padding:18px 20px 32px}
.om-page{display:grid;grid-template-columns:minmax(0,1fr) 268px;gap:24px;align-items:start}
@media (max-width:880px){.om-page{grid-template-columns:minmax(0,1fr)}.om-aside{display:none}}
.om-main{min-width:0}
.om-aside{min-width:0;display:flex;flex-direction:column;gap:18px;padding-top:2px}
.om-aside-section{padding-bottom:16px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.om-aside-section:last-child{border-bottom:0}
.om-aside-title{font-size:14px;font-weight:600;margin-bottom:8px;display:flex;align-items:center;gap:8px}
.om-aside-text{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.6;word-break:break-word}
.om-aside-meta{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary);margin-top:6px}
.om-aside-meta a{color:var(--dsw-alias-state-business-primary);text-decoration:none}
.om-aside-meta a:hover{text-decoration:underline}
.om-filebar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;border:1px solid var(--dsw-alias-border-l1);border-bottom:0;border-radius:var(--dsw-radius-md) var(--dsw-radius-md) 0 0;background:var(--dsw-alias-bg-layer-1)}
.om-filebar-branch{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
.om-filebar-stats{font-size:12px;color:var(--dsw-alias-label-secondary)}
.om-filebar-stats b{color:var(--dsw-alias-label-primary);font-weight:600}
.om-columns{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap}
.om-col-list{flex:1 1 240px;min-width:0;display:flex;flex-direction:column;gap:8px}
.om-col-detail{flex:2 1 320px;min-width:0}
.om-toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}
.om-actions-primary{display:flex;gap:10px;align-items:center;margin-top:18px}
.om-actions-danger{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1)}
.om-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);padding:6px 12px;border-radius:var(--dsw-radius-sm);cursor:pointer;font-size:12px;font-weight:500;line-height:1.4;transition:background-color .15s ease,border-color .15s ease}
.om-btn:hover:not(:disabled){border-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-card-fill-hover)}
.om-btn:active:not(:disabled){transform:scale(.98)}
.om-btn:focus-visible,.om-tab:focus-visible,.om-item:focus-visible,.om-switch input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.om-btn:disabled{opacity:.45;cursor:not-allowed}
.om-btn[data-kind="primary"]{background:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 75%,transparent);color:light-dark(var(--dsw-alias-label-on-color),var(--dsw-alias-label-primary-foreground));font-weight:600}
.om-btn[data-kind="primary"]:hover:not(:disabled){border-color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-state-success-primary);filter:brightness(1.06)}
.om-btn[data-kind="danger"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 20%,transparent);color:var(--dsw-alias-state-error-primary)}
.om-btn[data-kind="danger"]:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger);border-color:var(--dsw-alias-state-error-primary)}
.om-btn[data-kind="ghost"]{background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary)}
.om-btn[data-kind="ghost"]:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.om-card{background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);padding:14px 16px;margin-bottom:10px}
.om-card[data-active="true"]{border-color:var(--dsw-alias-state-business-primary)}
.om-row{display:flex;align-items:center;gap:10px}
.om-row-between{display:flex;align-items:center;justify-content:space-between;gap:10px}
.om-item{display:block;width:100%;text-align:left;background:transparent;border:0;border-bottom:1px solid var(--dsw-alias-border-l1);border-radius:0;padding:10px 12px;cursor:pointer;color:inherit;font:inherit}
.om-item:hover{background:var(--dsw-alias-interactive-bg-hover)}
.om-item[data-active="true"]{background:var(--dsw-alias-interactive-bg-hover);border-left:2px solid var(--dsw-alias-state-business-primary)}
.om-filelist{border:1px solid var(--dsw-alias-border-l1);border-radius:0 0 var(--dsw-radius-md) var(--dsw-radius-md);overflow:hidden}
.om-item-title{font-weight:600;font-size:13px;line-height:1.45;display:block}
.om-item-sum{font-size:12px;color:var(--dsw-alias-label-secondary);margin-top:4px;line-height:1.5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.om-meta{font-size:11px;color:var(--dsw-alias-label-tertiary);margin-top:6px;display:flex;gap:8px;flex-wrap:wrap}
.om-badge{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:500;padding:1px 7px;border-radius:999px;border:1px solid transparent;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover)}
.om-badge[data-tone="brand"]{color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent)}
.om-badge[data-tone="ok"]{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.om-badge[data-tone="warn"]{color:var(--dsw-alias-state-warn-label);background:color-mix(in srgb,var(--dsw-alias-state-warn-label) 12%,transparent)}
.om-badge[data-tone="error"]{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.om-field{display:flex;flex-direction:column;gap:5px;margin-bottom:12px}
.om-label{font-size:12px;color:var(--dsw-alias-label-secondary);font-weight:500}
.om-input,.om-textarea,.om-select{width:100%;box-sizing:border-box;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);padding:7px 10px;font:inherit;font-size:13px;line-height:1.5;transition:border-color .15s ease,box-shadow .15s ease}
.om-input:focus,.om-textarea:focus,.om-select:focus{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 20%,transparent)}
.om-input::placeholder,.om-textarea::placeholder{color:var(--dsw-alias-label-tertiary)}
.om-textarea{resize:vertical;min-height:140px;line-height:1.6;font-family:var(--dsh-font-family-code,var(--ds-font-family-code,inherit))}.om-textarea[data-short="true"]{min-height:64px;font-family:inherit}
.om-switch{display:flex;align-items:center;gap:10px;padding:6px 0;font-size:13px;cursor:pointer;background:transparent;border:0;color:inherit;text-align:left;width:100%}
.om-switch input{width:16px;height:16px;accent-color:var(--dsw-alias-state-business-primary);cursor:pointer}
.om-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
.om-empty{padding:32px 20px;text-align:center;color:var(--dsw-alias-label-secondary);border:1px dashed var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);font-size:13px;line-height:1.7}
.om-error{padding:10px 12px;border-radius:var(--dsw-radius-sm);border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 30%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);color:var(--dsw-alias-state-error-primary);font-size:13px;margin-bottom:12px;white-space:pre-wrap}
.om-note{padding:9px 12px;border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.65;margin-bottom:12px;background:var(--dsw-alias-interactive-bg-hover)}
.om-snippet{margin:0;font-size:13px;line-height:1.7;color:var(--dsw-alias-label-primary);white-space:pre-wrap;word-break:break-word}
.om-snippet mark{background:color-mix(in srgb,var(--dsw-alias-state-warn-label) 30%,transparent);color:inherit;border-radius:3px;padding:0 2px}
.om-detail-snippet{font-size:13px;line-height:1.8;max-height:360px;overflow:auto;padding:10px 12px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm)}
.om-detail-snippet mark{background:color-mix(in srgb,var(--dsw-alias-state-warn-label) 30%,transparent);color:inherit;border-radius:3px;padding:0 2px}
.om-section-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);margin:16px 0 8px}
.om-log{font-family:var(--dsh-font-family-code,var(--ds-font-family-code,inherit));font-size:12px;line-height:1.8;white-space:pre-wrap;word-break:break-word;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);padding:8px 10px}
.om-modal-mask{position:fixed;inset:0;background:var(--dsw-alias-bg-mask-3);display:flex;align-items:center;justify-content:center;z-index:60;padding:24px;animation:om-fade-in .12s ease-out}
.om-modal{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:20px 22px;max-width:640px;width:100%;max-height:80vh;overflow:auto;box-shadow:var(--dsw-elevation-prominent);animation:om-modal-in .14s ease-out}
@keyframes om-fade-in{from{opacity:0}to{opacity:1}}
@keyframes om-modal-in{from{opacity:0;transform:translateY(6px) scale(.985)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.om-modal-mask,.om-modal{animation:none}.om-btn,.om-tab,.om-item{transition:none}}
.om-modal:focus{outline:none}
.om-modal-title{font-size:15px;font-weight:600;margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.om-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
.om-toast{position:sticky;bottom:0;margin:8px 20px 12px;padding:8px 12px;border-radius:var(--dsw-radius-sm);font-size:12px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent)}
.om-toast[data-tone="error"]{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.om-toast[data-tone="ok"]{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}
.om-kv{display:grid;grid-template-columns:120px 1fr;gap:5px 10px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.om-kv b{color:var(--dsw-alias-label-primary);font-weight:500}
.om-mono{font-family:var(--dsh-font-family-code,var(--ds-font-family-code,inherit));font-size:11px;word-break:break-all}
`

    /* ------------------------------------------------------------------ */
    /* Primitives                                                          */
    /* ------------------------------------------------------------------ */

    function Button({ children, onClick, kind, disabled, title, type, className, ariaLabel, style }) {
      return h(
        'button',
        {
          className: className ? `om-btn ${className}` : 'om-btn',
          'data-kind': kind,
          onClick,
          disabled,
          title,
          type: type || 'button',
          'aria-label': ariaLabel,
          style,
        },
        children,
      )
    }

    function Badge({ children, tone }) {
      return h('span', { className: 'om-badge', 'data-tone': tone }, children)
    }

    function Field({ label, children, hint }) {
      return h(
        'label',
        { className: 'om-field' },
        h('span', { className: 'om-label' }, label),
        children,
        hint ? h('span', { className: 'om-label' }, hint) : null,
      )
    }

    function TextInput({ value, onChange, placeholder, type, readOnly, onKeyDown }) {
      return h('input', {
        className: 'om-input',
        type: type || 'text',
        value: value ?? '',
        placeholder,
        readOnly,
        onChange: (event) => onChange(event.target.value),
        onKeyDown,
      })
    }

    function TextArea({ value, onChange, rows, short, readOnly }) {
      return h('textarea', {
        className: 'om-textarea',
        'data-short': short ? 'true' : undefined,
        value: value ?? '',
        rows,
        readOnly,
        onChange: readOnly ? undefined : (event) => onChange(event.target.value),
      })
    }

    function Select({ value, onChange, options }) {
      return h(
        'select',
        { className: 'om-select', value, onChange: (event) => onChange(event.target.value) },
        options.map((option) => h('option', { key: option.value, value: option.value }, option.label)),
      )
    }

    function Switch({ checked, onChange, label }) {
      return h(
        'label',
        { className: 'om-switch' },
        h('input', {
          type: 'checkbox',
          role: 'switch',
          'aria-checked': Boolean(checked) ? 'true' : 'false',
          checked: Boolean(checked),
          onChange: (event) => onChange(event.target.checked),
        }),
        h('span', null, label),
      )
    }

    function Empty({ title, hint }) {
      return h('div', { className: 'om-empty' }, h('div', null, title), hint ? h('div', null, hint) : null)
    }

    function ErrorNote({ children }) {
      if (!children) return null
      return h('div', { className: 'om-error' }, String(children))
    }

    function Note({ children }) {
      if (!children) return null
      return h('div', { className: 'om-note' }, children)
    }

    function Snippet({ segments, detailed }) {
      if (!segments || segments.length === 0) return null
      return h(
        'p',
        {
          className: detailed ? 'om-snippet om-detail-snippet' : 'om-snippet',
          'data-detailed': detailed ? 'true' : undefined,
        },
        segments.map((segment, index) =>
          segment.hit ? h('mark', { key: index }, segment.text) : h('span', { key: index }, segment.text),
        ),
      )
    }

    /** Tracks open modals so only the topmost one handles Escape/Tab. */
    const MODAL_STACK = []

    function Modal({ title, children, onClose, actions }) {
      const container = useRef(null)
      const onCloseRef = useRef(onClose)
      useEffect(() => {
        onCloseRef.current = onClose
      }, [onClose])
      useEffect(() => {
        const token = {}
        MODAL_STACK.push(token)
        const isTop = () => MODAL_STACK[MODAL_STACK.length - 1] === token
        const previous = typeof document !== 'undefined' ? document.activeElement : null
        const node = container.current
        const focusables = () =>
          node
            ? Array.from(
                node.querySelectorAll(
                  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
                ),
              )
            : []
        const initial = focusables()
        if (initial.length > 0 && typeof initial[0].focus === 'function') initial[0].focus()
        else if (node) node.focus()
        const onKey = (event) => {
          if (!isTop()) return
          if (event.key === 'Escape') {
            event.stopPropagation()
            if (typeof onCloseRef.current === 'function') onCloseRef.current()
            return
          }
          if (event.key !== 'Tab') return
          const items = focusables()
          if (items.length === 0) {
            event.preventDefault()
            if (node) node.focus()
            return
          }
          const first = items[0]
          const last = items[items.length - 1]
          const active = document.activeElement
          if (event.shiftKey) {
            if (active === first || !node.contains(active)) {
              event.preventDefault()
              last.focus()
            }
          } else if (active === last || !node.contains(active)) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('keydown', onKey)
          const index = MODAL_STACK.indexOf(token)
          if (index >= 0) MODAL_STACK.splice(index, 1)
          if (previous && typeof previous.focus === 'function') previous.focus()
        }
      }, [])
      return h(
        'div',
        {
          className: 'om-modal-mask',
          onClick: (event) => {
            if (event.target === event.currentTarget) onClose()
          },
        },
        h(
          'div',
          {
            className: 'om-modal',
            ref: container,
            tabIndex: -1,
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': title,
          },
          h('div', { className: 'om-modal-title' }, title),
          children,
          h('div', { className: 'om-modal-actions' }, actions),
        ),
      )
    }

    /** In-app confirm/prompt dialog (window.prompt does not exist in Electron). */
    function DialogHost({ dialog, onDone }) {
      const { t } = useApp()
      const [value, setValue] = useState(dialog.defaultValue || '')
      useEffect(() => {
        setValue(dialog.defaultValue || '')
      }, [dialog])
      if (dialog.kind === 'confirm') {
        return h(
          Modal,
          {
            title: dialog.title || t.confirm,
            onClose: () => onDone(false),
            actions: [
              h(Button, { key: 'cancel', kind: 'ghost', onClick: () => onDone(false) }, t.cancel),
              h(Button, { key: 'ok', kind: 'primary', onClick: () => onDone(true) }, dialog.confirmLabel || t.confirm),
            ],
          },
          h('div', { className: 'om-note', style: { marginBottom: 0, whiteSpace: 'pre-wrap' } }, dialog.message),
        )
      }
      return h(
        Modal,
        {
          title: dialog.title || t.confirm,
          onClose: () => onDone(null),
          actions: [
            h(Button, { key: 'cancel', kind: 'ghost', onClick: () => onDone(null) }, t.cancel),
            h(Button, { key: 'ok', kind: 'primary', onClick: () => onDone(value) }, t.confirm),
          ],
        },
        h(
          'div',
          null,
          dialog.message ? h('div', { className: 'om-note', style: { whiteSpace: 'pre-wrap' } }, dialog.message) : null,
          h(TextInput, {
            value,
            onChange: setValue,
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                onDone(value)
              }
            },
          }),
        ),
      )
    }

    function useAsync(loader, deps) {
      const [state, setState] = useState({ loading: true, data: null, error: '' })
      const mounted = useRef(true)
      const run = useCallback(async () => {
        setState((previous) => ({ ...previous, loading: true, error: '' }))
        try {
          const data = await loader()
          if (mounted.current) setState({ loading: false, data, error: '' })
        } catch (error) {
          if (mounted.current) setState({ loading: false, data: null, error: error.message || String(error) })
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, deps)
      useEffect(() => {
        mounted.current = true
        void run()
        return () => {
          mounted.current = false
        }
      }, [run])
      return [state, run]
    }

    /* ------------------------------------------------------------------ */
    /* App context                                                         */
    /* ------------------------------------------------------------------ */

    const AppContext = React.createContext(null)

    function useApp() {
      return React.useContext(AppContext)
    }

    /** File-picker import for JSON exports, replacing prompt-based paste. */
    function ImportJsonButton({ label, onBundle, disabled }) {
      const { t, notify } = useApp()
      const inputRef = useRef(null)
      const handleChange = async (event) => {
        const file = event.target && event.target.files ? event.target.files[0] : null
        if (event.target) event.target.value = ''
        if (!file) return
        try {
          const bundle = JSON.parse(await file.text())
          await onBundle(bundle)
        } catch (error) {
          if (typeof notify === 'function') notify(`${t.importFailed}: ${error?.message ?? error}`, 'error')
        }
      }
      return h(
        React.Fragment,
        null,
        h(Button, { onClick: () => inputRef.current && inputRef.current.click(), disabled, title: label }, label),
        h('input', {
          type: 'file',
          accept: '.json,application/json',
          ref: inputRef,
          style: { display: 'none' },
          onChange: handleChange,
        }),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Sidebar icon                                                        */
    /* ------------------------------------------------------------------ */

    function SidebarIcon({ size = 20, active }) {
      const color = active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)'
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: size,
          height: size,
          'aria-hidden': 'true',
          style: { display: 'block', color, pointerEvents: 'none' },
          fill: 'none',
        },
        h('rect', { x: 3, y: 4, width: 12, height: 3.2, rx: 1.2, fill: 'currentColor', opacity: 0.45 }),
        h('rect', { x: 3, y: 9, width: 15, height: 3.2, rx: 1.2, fill: 'currentColor', opacity: 0.72 }),
        h('rect', { x: 3, y: 14, width: 15, height: 6, rx: 1.8, fill: 'currentColor' }),
        h('circle', { cx: 6.4, cy: 17, r: 0.9, fill: 'var(--dsw-alias-bg-base)' }),
        h('path', { d: 'M8.8 16.2h6M8.8 18.2h4', stroke: 'var(--dsw-alias-bg-base)', strokeWidth: 1.1, strokeLinecap: 'round' }),
        h('path', { d: 'M19 11.4l2.6-1.8v8l-2.6-1.8z', fill: 'currentColor' }),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Write confirmation                                                  */
    /* ------------------------------------------------------------------ */

    function ConfirmWriteModal({ preview, library, onClose, onDecide }) {
      const { t } = useApp()
      const title =
        library === 'profile'
          ? t.confirmProfileTitle
          : library === 'knowledge'
            ? t.confirmKnowledgeTitle
            : t.confirmMemoryTitle
      const rows = [
        [t.titleField, preview.title],
        [t.summaryField, preview.summary],
        [t.tagsField, (preview.tags || []).join(', ')],
        [t.keywordsField, (preview.keywords || []).join(', ')],
        [t.pathField, preview.path || '—'],
        [t.characters, String(preview.characters ?? 0)],
      ]
      return h(
        Modal,
        {
          title,
          onClose: () => onDecide(false),
          actions: [
            h(Button, { key: 'cancel', kind: 'ghost', onClick: () => onDecide(false) }, t.cancel),
            h(Button, { key: 'ok', kind: 'primary', onClick: () => onDecide(true) }, t.confirm),
          ],
        },
        h(
          'div',
          { className: 'om-kv' },
          rows.map(([label, value]) => [
            h('span', { key: `${label}-l` }, label),
            h('b', { key: `${label}-v` }, String(value ?? '')),
          ]),
        ),
        preview.bodyPreview
          ? h(
              'div',
              { style: { marginTop: 10 } },
              h('div', { className: 'om-label' }, t.bodyPreview),
              h('p', { className: 'om-snippet' }, preview.bodyPreview),
            )
          : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* Record editor — the single editor for every library                 */
    /* ------------------------------------------------------------------ */

    function RecordEditor({ library, record, facets, onSaved, onDeleted, onCancel }) {
      const { api, t, askConfirm, writeConfirm } = useApp()
      const [form, setForm] = useState(() => ({
        path: record?.path || '',
        title: record?.title || '',
        facet: record?.facet || '',
        tags: (record?.tags || []).join(', '),
        keywords: (record?.keywords || []).join(', '),
        summary: record?.summary || '',
        body: record?.body || '',
      }))
      const [status, setStatus] = useState(record?.status || 'active')
      const [pending, setPending] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [loadingBody, setLoadingBody] = useState(Boolean(record?.path && record.body === undefined))
      const [bodyLoaded, setBodyLoaded] = useState(Boolean(record?.path && record.body !== undefined))
      const update = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }))

      // List rows omit the body; always load the stored file before editing so a
      // save can never replace a real body with an empty one.
      useEffect(() => {
        if (!record?.path || record.body !== undefined) return undefined
        let alive = true
        api
          .call('readRecord', { path: record.path })
          .then((result) => {
            if (!alive) return
            setForm((previous) => ({
              ...previous,
              body: result.record.body || '',
              summary: previous.summary || result.record.summary || '',
            }))
            setStatus(result.record.status || 'active')
            setBodyLoaded(true)
            setLoadingBody(false)
          })
          .catch((loadError) => {
            if (!alive) return
            setError(loadError.message)
            setLoadingBody(false)
          })
        return () => {
          alive = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [record?.path])

      const buildPayload = () => ({
        path: form.path,
        title: form.title,
        facet: form.facet,
        tags: form.tags
          .split(/[,，]/)
          .map((item) => item.trim())
          .filter(Boolean),
        keywords: form.keywords
          .split(/[,，]/)
          .map((item) => item.trim())
          .filter(Boolean),
        summary: form.summary,
        body: form.body,
      })

      const submit = async () => {
        setBusy(true)
        setError('')
        try {
          // Never save before the stored body was read back: an empty body must
          // not silently replace a real one.
          if (form.path && !bodyLoaded) {
            setError(t.bodyNotLoaded)
            return
          }
          const payload = buildPayload()
          if (!writeConfirm) {
            const saved = await api.call('saveRecord', { library, record: payload, confirm: true })
            onSaved && onSaved(saved.record)
            return
          }
          const preview = await api.call('saveRecord', { library, record: payload, confirm: false })
          if (!preview.needsConfirmation) {
            onSaved && onSaved(preview.record)
            return
          }
          setPending({ preview, payload })
        } catch (writeError) {
          setError(writeError.message || String(writeError))
        } finally {
          setBusy(false)
        }
      }

      const decide = async (confirmed) => {
        const current = pending
        setPending(null)
        if (!confirmed || !current) return
        setBusy(true)
        setError('')
        try {
          const saved = await api.call('saveRecord', { library, record: current.payload, confirm: true })
          onSaved && onSaved(saved.record)
        } catch (writeError) {
          setError(writeError.message || String(writeError))
        } finally {
          setBusy(false)
        }
      }

      const changeStatus = async (next) => {
        if (!form.path) return
        if (writeConfirm && next === 'expired' && !(await askConfirm(t.confirmExpire))) return
        setBusy(true)
        setError('')
        try {
          const preview = await api.call('setRecordStatus', {
            path: form.path,
            status: next,
            confirm: !writeConfirm,
          })
          if (preview.needsConfirmation) {
            if (!(await askConfirm(t.confirmStatusChange))) {
              setBusy(false)
              return
            }
            await api.call('setRecordStatus', { path: form.path, status: next, confirm: true })
          }
          setStatus(next)
          onSaved && onSaved()
        } catch (statusError) {
          setError(statusError.message)
        } finally {
          setBusy(false)
        }
      }

      const remove = async () => {
        if (!form.path) return
        if (writeConfirm && !(await askConfirm(`${t.confirmDelete}\n${form.path}`))) return
        setBusy(true)
        setError('')
        try {
          const preview = await api.call('deleteRecord', { path: form.path, confirm: !writeConfirm })
          if (preview.needsConfirmation) {
            await api.call('deleteRecord', { path: form.path, confirm: true })
          }
          onDeleted && onDeleted()
        } catch (deleteError) {
          setError(deleteError.message)
        } finally {
          setBusy(false)
        }
      }

      return h(
        'div',
        { className: 'om-card' },
        h(ErrorNote, null, error),
        h(Field, { label: t.titleField }, h(TextInput, { value: form.title, onChange: update('title') })),
        library === 'profile'
          ? h(
              Field,
              { label: t.facetField },
              h(Select, {
                value: form.facet,
                onChange: update('facet'),
                options: [{ value: '', label: '—' }].concat(
                  (facets || []).map((facet) => ({ value: facet.id, label: facetLabel(facet.id, t) })),
                ),
              }),
            )
          : null,
        h(Field, { label: t.tagsField }, h(TextInput, { value: form.tags, onChange: update('tags') })),
        h(Field, { label: t.keywordsField }, h(TextInput, { value: form.keywords, onChange: update('keywords') })),
        h(
          Field,
          { label: t.summaryField },
          h(TextArea, { value: form.summary, onChange: update('summary'), short: true, rows: 3 }),
        ),
        h(Field, { label: t.bodyField }, h(TextArea, { value: form.body, onChange: update('body'), rows: 14 })),
        h(
          'div',
          { className: 'om-actions-primary' },
          h(
            Button,
            { kind: 'primary', onClick: submit, disabled: busy || loadingBody },
            busy ? '…' : loadingBody ? t.loading : t.save,
          ),
          h(Button, { kind: 'ghost', onClick: onCancel }, t.cancel),
        ),
        form.path
          ? h(
              'div',
              { className: 'om-actions-danger' },
              h(
                Button,
                { disabled: busy || loadingBody, onClick: () => changeStatus(status === 'active' ? 'archived' : 'active') },
                status === 'active' ? t.archive : t.restore,
              ),
              h(Button, { disabled: busy || loadingBody, onClick: () => changeStatus('expired') }, t.expire),
              h(Button, { kind: 'danger', disabled: busy || loadingBody, onClick: remove }, t.remove),
            )
          : null,
        form.path ? h('div', { className: 'om-meta' }, h(Badge, { tone: status === 'active' ? 'ok' : 'warn' }, statusLabel(status, t))) : null,
        pending
          ? h(ConfirmWriteModal, {
              preview: pending.preview,
              library,
              onClose: () => decide(false),
              onDecide: decide,
            })
          : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* Profile tab                                                         */
    /* ------------------------------------------------------------------ */

    function ProfileTab({ facets, onChanged, externalRevision }) {
      const { api, t, notify } = useApp()
      const [state, reload] = useAsync(
        () => api.call('listRecords', { library: 'profile', includeArchived: true }),
        [externalRevision],
      )
      const [editing, setEditing] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')

      const onSaved = () => {
        setEditing(null)
        void reload()
        onChanged && onChanged()
      }

      const exportProfile = async () => {
        setBusy(true)
        setError('')
        try {
          const { bundle, filename } = await api.call('exportProfile')
          if (!downloadJson(filename, bundle)) setError(t.exportFailed)
        } catch (exportError) {
          setError(exportError.message)
        } finally {
          setBusy(false)
        }
      }

      const synthesize = async () => {
        setBusy(true)
        setError('')
        try {
          const result = await api.call('synthesizeProfile')
          if (result.skipped === 'running') {
            if (typeof notify === 'function') notify(t.profileSynthesisRunning, '')
          } else if (result.skipped === 'no-records' || result.skipped === 'too-few-records') {
            if (typeof notify === 'function') notify(t.profileSynthesisSkipped, '')
          } else if (!result.ok) {
            const message = `${t.profileSynthesisFailed}: ${result.error || result.skipped || ''}`
            setError(message)
            if (typeof notify === 'function') notify(message, 'error')
          } else {
            if (typeof notify === 'function') {
              notify(`${t.profileSynthesized}: +${result.created} / ~${result.updated} · ${result.workspaces} ws`, 'ok')
            }
            await reload()
            onChanged && onChanged()
          }
        } catch (synthesisError) {
          setError(synthesisError.message)
        } finally {
          setBusy(false)
        }
      }

      const records = state.data?.records ?? []
      const showEmpty = !state.loading && records.length === 0

      return h(
        'div',
        null,
        h(ErrorNote, null, state.error || error),
        h(
          'div',
          { className: 'om-toolbar' },
          h(Button, { kind: 'primary', onClick: () => setEditing({}) }, t.newProfile),
          h(Button, { onClick: synthesize, disabled: busy }, t.synthesizeProfile),
          h(Button, { onClick: () => void reload(), disabled: busy }, t.refresh),
          h(Button, { onClick: exportProfile, disabled: busy }, t.exportJson),
          h(ImportJsonButton, {
            label: t.importJson,
            disabled: busy,
            onBundle: async (bundle) => {
              await api.call('importProfile', { bundle })
              await reload()
              onChanged && onChanged()
            },
          }),
        ),
        h(Note, null, t.profileNote),
        h(Note, null, t.synthesizeProfileHint),
        editing
          ? h(RecordEditor, {
              library: 'profile',
              record: editing,
              facets,
              onSaved,
              onDeleted: onSaved,
              onCancel: () => setEditing(null),
            })
          : null,
        state.loading && !state.data ? h('div', { className: 'om-note' }, t.loading) : null,
        showEmpty ? h(Empty, { title: t.empty, hint: t.profileExampleHint }) : null,
        records.length > 0
          ? h(
              'div',
              { className: 'om-grid' },
              records.map((record) =>
                h(
                  'div',
                  { key: record.path, className: 'om-card' },
                  h(
                    'div',
                    { className: 'om-row-between' },
                    h('span', { className: 'om-item-title' }, record.title),
                    h(
                      'span',
                      { className: 'om-row' },
                      record.facet ? h(Badge, { tone: 'brand' }, facetLabel(record.facet, t)) : null,
                      h(Badge, { tone: record.status === 'active' ? 'ok' : 'warn' }, statusLabel(record.status, t)),
                    ),
                  ),
                  h('div', { className: 'om-item-sum' }, record.summary || record.preview),
                  h(
                    'div',
                    { className: 'om-meta' },
                    (record.tags || []).map((tag) => h(Badge, { key: tag }, `#${tag}`)),
                    h('span', { className: 'om-mono' }, record.updated || ''),
                  ),
                  h(
                    'div',
                    { className: 'om-toolbar', style: { marginTop: 10, marginBottom: 0 } },
                    h(Button, { kind: 'ghost', onClick: () => setEditing(record) }, t.edit),
                  ),
                ),
              ),
            )
          : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* Projects tab                                                        */
    /* ------------------------------------------------------------------ */

    function ProjectsTab({ projects, activeProject, onChanged }) {
      const { api, t, askConfirm, writeConfirm } = useApp()
      const [title, setTitle] = useState('')
      const [description, setDescription] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')

      const create = async () => {
        if (title.trim() === '') return
        setBusy(true)
        setError('')
        try {
          await api.call('createProject', { title, description })
          setTitle('')
          setDescription('')
          onChanged && onChanged()
        } catch (createError) {
          setError(createError.message)
        } finally {
          setBusy(false)
        }
      }

      const act = async (method, projectId, extra) => {
        setBusy(true)
        setError('')
        try {
          const result = await api.call(method, { projectId, ...(extra || {}) })
          if (result && result.needsConfirmation) {
            if (!(await askConfirm(`${t.confirmDelete}\n${projectId}`))) {
              setBusy(false)
              return
            }
            await api.call(method, { projectId, confirm: true, ...(extra || {}) })
          }
          // Entering a workspace is a natural moment to refresh the cross-workspace
          // profile if it is due; the Host enforces the interval and min records.
          if (method === 'switchProject') void api.call('maybeSynthesizeProfile').catch(() => {})
          onChanged && onChanged()
        } catch (actionError) {
          setError(actionError.message)
        } finally {
          setBusy(false)
        }
      }

      // The Host decides whether a confirmation is required from settings.writeConfirm;
      // share the panel's live setting instead of fetching status on every click.
      const actWrite = async (method, projectId, extra) =>
        act(method, projectId, { ...(extra || {}), confirm: !writeConfirm })

      return h(
        'div',
        null,
        h(ErrorNote, null, error),
        h(
          'div',
          { className: 'om-card' },
          h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.newProject),
          h(Field, { label: t.projectName }, h(TextInput, { value: title, onChange: setTitle })),
          h(Field, { label: t.projectDesc }, h(TextInput, { value: description, onChange: setDescription })),
          h(Button, { kind: 'primary', onClick: create, disabled: busy || title.trim() === '' }, t.newProject),
        ),
        projects.length === 0
          ? h(Empty, { title: t.noProject, hint: t.noProjectHint })
          : projects.map((project) =>
              h(
                'div',
                {
                  key: project.id,
                  className: 'om-card',
                  'data-active': activeProject && activeProject.id === project.id ? 'true' : 'false',
                },
                h(
                  'div',
                  { className: 'om-row-between' },
                  h(
                    'div',
                    null,
                    h(
                      'span',
                      { className: 'om-row', style: { gap: 8 } },
                      h('span', { className: 'om-item-title' }, project.title),
                      activeProject && activeProject.id === project.id
                        ? h(Badge, { tone: 'brand' }, t.current)
                        : null,
                      h(
                        Badge,
                        { tone: project.status === 'active' ? 'ok' : 'warn' },
                        project.status === 'active' ? t.active : t.archived,
                      ),
                      project.damaged ? h(Badge, { tone: 'error' }, t.damaged) : null,
                    ),
                    h('div', { className: 'om-item-sum' }, project.description || ''),
                    h(
                      'div',
                      { className: 'om-meta' },
                      h('span', { className: 'om-mono' }, project.id),
                      h('span', null, `${t.knowledge} ${project.knowledgeCount}`),
                      h('span', null, `${t.memory} ${project.memoryCount}`),
                      h('span', null, project.updated || ''),
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'om-toolbar', style: { marginTop: 10, marginBottom: 0 } },
                  h(
                    Button,
                    {
                      kind: 'primary',
                      disabled: busy || (activeProject && activeProject.id === project.id),
                      onClick: () => act('switchProject', project.id),
                    },
                    t.switchProject,
                  ),
                  h(
                    Button,
                    {
                      disabled: busy,
                      onClick: () =>
                        act('setProjectStatus', project.id, {
                          status: project.status === 'active' ? 'archived' : 'active',
                        }),
                    },
                    project.status === 'active' ? t.archive : t.restore,
                  ),
                  h(Button, { kind: 'danger', disabled: busy, onClick: () => actWrite('deleteProject', project.id) }, t.remove),
                ),
              ),
            ),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Project libraries                                                   */
    /* ------------------------------------------------------------------ */

    function RecordList({ library, projectId, selected, onSelect, includeArchived, refreshKey, externalRevision }) {
      const { api, t } = useApp()
      const [state, reload] = useAsync(
        () => api.call('listRecords', { library, projectId, includeArchived }),
        [library, projectId, includeArchived, refreshKey, externalRevision],
      )
      const records = state.data?.records ?? []
      return h(
        'div',
        { className: 'om-col-list' },
        h(
          'div',
          { className: 'om-row-between' },
          h(
            'span',
            { className: 'om-section-title', style: { margin: 0 } },
            library === 'knowledge' ? t.knowledge : t.memory,
          ),
          h(Button, { kind: 'ghost', onClick: () => void reload() }, t.refresh),
        ),
        h(ErrorNote, null, state.error),
        state.loading && !state.data ? h('div', { className: 'om-note' }, t.loading) : null,
        !state.loading && records.length === 0 ? h(Empty, { title: t.empty, hint: t.emptyHint }) : null,
        records.map((record) =>
          h(
            'button',
            {
              key: record.path,
              className: 'om-item',
              'data-active': selected && selected.path === record.path ? 'true' : 'false',
              onClick: () => onSelect(record),
            },
            h('span', { className: 'om-item-title' }, record.title),
            h('span', { className: 'om-item-sum' }, record.summary),
            h(
              'span',
              { className: 'om-meta' },
              record.status !== 'active' ? h(Badge, { tone: 'warn' }, statusLabel(record.status, t)) : null,
              (record.tags || []).slice(0, 3).map((tag) => h(Badge, { key: tag }, `#${tag}`)),
              h('span', null, record.updated || ''),
            ),
          ),
        ),
      )
    }

    function RecallPanel({ projectId, libraries }) {
      const { api, t, notify } = useApp()
      const [query, setQuery] = useState('')
      const [library, setLibrary] = useState('auto')
      const [result, setResult] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')

      // A result must never outlive the question it answered.
      useEffect(() => {
        setResult(null)
        setError('')
      }, [query, library])

      const run = async () => {
        setBusy(true)
        setError('')
        try {
          setResult(await api.call('recall', { query, library, projectId }))
        } catch (recallError) {
          setError(recallError.message)
        } finally {
          setBusy(false)
        }
      }

      const inject = async () => {
        if (!result) return
        setBusy(true)
        setError('')
        try {
          const receipt = await api.call('inject', { text: result.text })
          if (typeof notify === 'function') notify(`${t.injected} · ${receipt.characters}`, 'ok')
        } catch (injectError) {
          setError(injectError.code === 'NO_LIVE_AGENT' ? t.noAgent : injectError.message)
        } finally {
          setBusy(false)
        }
      }

      return h(
        'div',
        { className: 'om-card' },
        h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.recall),
        h(Note, null, t.recallHint),
        h(Field, { label: t.search }, h(TextInput, { value: query, onChange: setQuery })),
        h(
          Field,
          { label: t.forceLibrary },
          h(Select, {
            value: library,
            onChange: setLibrary,
            options: [
              { value: 'auto', label: t.auto },
              { value: 'profile', label: libraries.profile },
              { value: 'knowledge', label: libraries.knowledge },
              { value: 'memory', label: libraries.memory },
              { value: 'all', label: t.all },
            ],
          }),
        ),
        h(
          'div',
          { className: 'om-toolbar' },
          h(Button, { kind: 'primary', onClick: run, disabled: busy }, t.preview),
          h(Button, { onClick: inject, disabled: busy || !result }, t.inject),
        ),
        h(ErrorNote, null, error),
        result
          ? h(
              'div',
              null,
              h(
                'div',
                { className: 'om-meta' },
                h(
                  'span',
                  null,
                  `${t.intent}: ${libraries[result.intent.library] || result.intent.library}${
                    typeof result.intent.confidence === 'number'
                      ? ` (${Math.round(result.intent.confidence * 100)}%)`
                      : ''
                  }`,
                ),
                h('span', null, `${t.resultCount} ${result.total}`),
                result.query ? h('span', null, `${t.recallResultFor}: ${result.query}`) : null,
              ),
              result.groups.map((group) =>
                h(
                  'div',
                  { key: group.library, style: { marginTop: 14 } },
                  h(
                    'div',
                    { className: 'om-row-between' },
                    h('span', { className: 'om-item-title' }, libraries[group.library] || group.label),
                    h(
                      'span',
                      { className: 'om-row' },
                      group.enabled
                        ? h(Badge, { tone: 'ok' }, String(group.results.length))
                        : h(Badge, { tone: 'warn' }, t.statusOff),
                      group.crossProject ? h(Badge, { tone: 'brand' }, t.crossProject) : null,
                    ),
                  ),
                  group.skipped
                    ? h(
                        'div',
                        { className: 'om-item-sum' },
                        group.skippedCode === 'off'
                          ? t.skippedRecallOff
                          : group.skippedCode === 'no-project'
                            ? t.skippedNoProject
                            : group.skipped,
                      )
                    : null,
                  group.results.map((hit) =>
                    h(
                      'div',
                      { key: hit.path, className: 'om-card', style: { marginTop: 8 } },
                      h('span', { className: 'om-item-title' }, hit.title),
                      h(Snippet, { segments: hit.snippet }),
                      h('div', { className: 'om-meta' }, h('span', { className: 'om-mono' }, hit.path)),
                    ),
                  ),
                ),
              ),
              h(
                'details',
                { style: { marginTop: 14 } },
                h('summary', { className: 'om-label' }, t.injectedText),
                h(TextArea, { value: result.text, readOnly: true, rows: 12 }),
              ),
            )
          : null,
      )
    }

    function TagStrip({ projectId, selectedTags, onToggle }) {
      const { api, t } = useApp()
      const [state] = useAsync(() => api.call('tags', { projectId }), [projectId])
      const tags = state.data?.tags ?? []
      if (tags.length === 0) return h('div', { className: 'om-note' }, t.noTags)
      return h(
        'div',
        null,
        h('div', { className: 'om-section-title' }, t.tagFilter),
        h(
          'div',
          { className: 'om-toolbar' },
          tags.slice(0, 60).map((item) =>
            h(
              Button,
              {
                key: `${item.library}:${item.tag}`,
                kind: selectedTags.includes(item.tag) ? 'primary' : 'ghost',
                onClick: () => onToggle(item.tag),
              },
              `#${item.tag} · ${item.count}`,
            ),
          ),
        ),
      )
    }

    function SearchPanel({ projectId, libraries, crossProjectDefault }) {
      const { api, t } = useApp()
      const [settings, setSettings] = useState({})
      useEffect(() => {
        void api
          .call('status')
          .then((data) => setSettings(data?.settings || {}))
          .catch(() => {})
      }, [api])
      const [query, setQuery] = useState('')
      const [selection, setSelection] = useState(['profile', 'knowledge', 'memory'])
      const [selectedTags, setSelectedTags] = useState([])
      const [from, setFrom] = useState('')
      const [to, setTo] = useState('')
      const [allProjects, setAllProjects] = useState(Boolean(crossProjectDefault))
      const [includeArchived, setIncludeArchived] = useState(false)
      const [includeCandidates, setIncludeCandidates] = useState(false)
      const [result, setResult] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')

      const toggle = (name) =>
        setSelection((previous) =>
          previous.includes(name) ? previous.filter((item) => item !== name) : [...previous, name],
        )

      const toggleTag = (tag) =>
        setSelectedTags((previous) =>
          previous.includes(tag) ? previous.filter((item) => item !== tag) : [...previous, tag],
        )

      const clearFilters = () => {
        setSelectedTags([])
        setFrom('')
        setTo('')
        setAllProjects(Boolean(crossProjectDefault))
        setIncludeArchived(false)
        setIncludeCandidates(false)
      }

      const run = async () => {
        setBusy(true)
        setError('')
        try {
          setResult(
            await api.call('search', {
              query,
              libraries: selection,
              projectId,
              tags: selectedTags,
              from,
              to,
              scope: allProjects ? 'all' : 'current',
              includeArchived,
              includeCandidates,
              detailLength: settings.searchDetailChars,
            }),
          )
        } catch (searchError) {
          setError(searchError.message)
        } finally {
          setBusy(false)
        }
      }

      return h(
        'div',
        { className: 'om-card' },
        h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.search),
        h(Note, null, t.searchHint),
        h(Field, { label: t.search }, h(TextInput, { value: query, onChange: setQuery })),
        h(TagStrip, { projectId, selectedTags, onToggle: toggleTag }),
        h(
          'div',
          { className: 'om-toolbar' },
          ['profile', 'knowledge', 'memory'].map((name) =>
            h(
              Button,
              { key: name, kind: selection.includes(name) ? 'primary' : 'default', onClick: () => toggle(name) },
              libraries[name],
            ),
          ),
          selection.length === 0 ? h('span', { className: 'om-label' }, t.selectAll) : null,
          h(
            Button,
            {
              kind: 'ghost',
              onClick: () => setSelection(['profile', 'knowledge', 'memory']),
            },
            t.selectAll,
          ),
        ),
        h(
          'div',
          { className: 'om-grid' },
          h(Field, { label: t.dateFrom }, h(TextInput, { type: 'date', value: from, onChange: setFrom })),
          h(Field, { label: t.dateTo }, h(TextInput, { type: 'date', value: to, onChange: setTo })),
          h(
            Field,
            { label: t.resultDetailLength },
            h(TextInput, {
              type: 'number',
              value: settings.searchDetailChars ?? 1200,
              onChange: (value) => setSettings((previous) => ({ ...previous, searchDetailChars: Number(value) })),
            }),
          ),
        ),
        h(Note, null, t.resultDetailLengthHint),
        h(
          'div',
          null,
          h(Switch, { checked: allProjects, onChange: setAllProjects, label: t.scopeAllProjects }),
          h(Switch, { checked: includeArchived, onChange: setIncludeArchived, label: t.includeArchived }),
          h(Switch, { checked: includeCandidates, onChange: setIncludeCandidates, label: t.includeCandidates }),
        ),
        h(
          'div',
          { className: 'om-toolbar' },
          h(Button, { kind: 'primary', onClick: run, disabled: busy || selection.length === 0 }, t.search),
          h(Button, { onClick: clearFilters }, t.clearFilters),
        ),
        h(ErrorNote, null, error),
        result?.embedding
          ? (() => {
              const embedding = result.embedding
              const text = embedding.error
                ? `${t.embeddingError}: ${embedding.error}`
                : embedding.enabled && !embedding.configured
                  ? t.embeddingNotConfigured
                  : embedding.used
                    ? t.embeddingUsed
                    : ''
              return text ? h(Note, null, text) : null
            })()
          : null,
        result
          ? h(
              'div',
              { style: { marginTop: 12 } },
              result.results.length === 0
                ? h(Empty, { title: t.noMatch })
                : result.results.map((hit) =>
                    h(
                      'div',
                      { key: `${hit.library}:${hit.path}`, className: 'om-card' },
                      h(
                        'div',
                        { className: 'om-row-between' },
                        h('span', { className: 'om-item-title' }, hit.title),
                        h(
                          'span',
                          { className: 'om-row' },
                          h(Badge, { tone: 'brand' }, libraries[hit.library]),
                          hit.status !== 'active' ? h(Badge, { tone: 'warn' }, statusLabel(hit.status, t)) : null,
                          hit.score > 0 ? h(Badge, null, String(hit.score)) : null,
                        ),
                      ),
                      h(Snippet, { segments: hit.detail || hit.snippet, detailed: true }),
                      hit.detail
                        ? null
                        : hit.bodySnippet && hit.bodySnippet.length > 0
                          ? h(Snippet, { segments: hit.bodySnippet })
                          : null,
                      h(
                        'div',
                        { className: 'om-meta' },
                        hit.projectTitle ? h('span', null, hit.projectTitle) : null,
                        (hit.tags || []).slice(0, 6).map((tag) => h(Badge, { key: tag }, `#${tag}`)),
                        h('span', { className: 'om-mono' }, hit.path),
                      ),
                    ),
                  ),
            )
          : null,
      )
    }

    function ProjectTab({ project, facets, onChanged, externalRevision, crossProject }) {
      const { api, t } = useApp()
      const [mode, setMode] = useState('knowledge')
      const [selected, setSelected] = useState(null)
      const [refreshKey, setRefreshKey] = useState(0)
      const [includeArchived, setIncludeArchived] = useState(false)
      const [editorOpen, setEditorOpen] = useState(false)
      const [validateResult, setValidateResult] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const projectId = project ? project.id : undefined

      useEffect(() => {
        setSelected(null)
        setEditorOpen(false)
      }, [projectId, mode])

      const libraries = { profile: t.profile, knowledge: t.knowledge, memory: t.memory }
      // Without a project only recall and search remain reachable.
      const effectiveMode = project ? mode : mode === 'search' ? 'search' : 'recall'
      const refresh = () => {
        setRefreshKey((value) => value + 1)
        onChanged && onChanged()
      }

      const exportProject = async () => {
        setBusy(true)
        setError('')
        try {
          const { bundle, filename } = await api.call('exportProject', { projectId })
          if (!downloadJson(filename, bundle)) setError(t.exportFailed)
        } catch (exportError) {
          setError(exportError.message)
        } finally {
          setBusy(false)
        }
      }

      const validate = async () => {
        setBusy(true)
        setError('')
        try {
          setValidateResult(await api.call('validate'))
        } catch (validateError) {
          setError(validateError.message)
        } finally {
          setBusy(false)
        }
      }

      const libraryButtons = h(
        'div',
        { className: 'om-toolbar' },
        project
          ? h(
              Button,
              { kind: effectiveMode === 'knowledge' ? 'primary' : 'default', onClick: () => setMode('knowledge') },
              t.knowledge,
            )
          : null,
        project
          ? h(
              Button,
              { kind: effectiveMode === 'memory' ? 'primary' : 'default', onClick: () => setMode('memory') },
              t.memory,
            )
          : null,
        h(
          Button,
          { kind: effectiveMode === 'recall' ? 'primary' : 'default', onClick: () => setMode('recall') },
          t.recall,
        ),
        h(
          Button,
          { kind: effectiveMode === 'search' ? 'primary' : 'default', onClick: () => setMode('search') },
          t.search,
        ),
        h('span', { style: { flex: 1 } }),
        project ? h(Button, { onClick: exportProject, disabled: busy }, t.exportJson) : null,
        project
          ? h(ImportJsonButton, {
              label: t.importJson,
              disabled: busy,
              onBundle: async (bundle) => {
                await api.call('importProject', { bundle, projectId })
                refresh()
              },
            })
          : null,
        h(Button, { onClick: validate, disabled: busy }, t.validate),
      )

      const validationBlock = validateResult
        ? h(
            'div',
            { className: 'om-card' },
            h(
              'div',
              { className: 'om-row-between' },
              h('span', { className: 'om-item-title' }, `${t.validateResult}: ${validateResult.total}`),
              h(
                Badge,
                { tone: validateResult.ok ? 'ok' : 'error' },
                validateResult.ok ? 'OK' : `${validateResult.damaged.length} ${t.damaged}`,
              ),
            ),
            validateResult.damaged.length > 0
              ? h(
                  'ul',
                  { className: 'om-list-plain' },
                  validateResult.damaged.map((item) =>
                    h('li', { key: item.path }, h('span', { className: 'om-mono' }, item.path), ` — ${localizeProblems(item.problems, t).join('; ')}`),
                  ),
                )
              : null,
          )
        : null

      if (!project) {
        return h(
          'div',
          null,
          h(ErrorNote, null, error),
          libraryButtons,
          validationBlock,
          h(Empty, { title: t.noProject, hint: t.noProjectHint }),
          effectiveMode === 'search'
            ? h(SearchPanel, { libraries, crossProjectDefault: crossProject })
            : h(RecallPanel, { libraries }),
        )
      }

      return h(
        'div',
        null,
        h(ErrorNote, null, error),
        h(
          'div',
          { className: 'om-toolbar' },
          h(Badge, { tone: 'brand' }, project.title),
          h('span', { style: { flex: 1 } }),
          h(
            Button,
            {
              kind: 'primary',
              onClick: () => {
                setSelected(null)
                setEditorOpen(true)
              },
            },
            mode === 'memory' ? `+ ${t.newMemory}` : `+ ${t.newKnowledge}`,
          ),
          h(Switch, { checked: includeArchived, onChange: setIncludeArchived, label: t.includeArchived }),
        ),
        libraryButtons,
        validationBlock,
        mode === 'knowledge' || mode === 'memory'
          ? h(
              'div',
              { className: 'om-columns' },
              h(RecordList, {
                library: mode,
                projectId,
                selected,
                includeArchived,
                refreshKey,
                externalRevision,
                onSelect: (record) => {
                  setSelected(record)
                  setEditorOpen(false)
                },
              }),
              h(
                'div',
                { className: 'om-col-detail' },
                editorOpen
                  ? h(RecordEditor, {
                      library: mode,
                      record: {},
                      facets,
                      onCancel: () => setEditorOpen(false),
                      onSaved: () => {
                        setEditorOpen(false)
                        refresh()
                      },
                    })
                  : selected
                    ? h(RecordEditor, {
                        library: mode,
                        record: selected,
                        facets,
                        onCancel: () => setSelected(null),
                        onSaved: () => {
                          setSelected(null)
                          refresh()
                        },
                        onDeleted: () => {
                          setSelected(null)
                          refresh()
                        },
                      })
                    : h(Empty, { title: t.selectHint, hint: t.emptyHint }),
              ),
            )
          : null,
        mode === 'recall' ? h(RecallPanel, { projectId, libraries }) : null,
        mode === 'search' ? h(SearchPanel, { projectId, libraries, crossProjectDefault: crossProject }) : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* Settings tab                                                        */
    /* ------------------------------------------------------------------ */

    function SettingsTab({ status, onChanged }) {
      const { api, t, ctx, notify, askConfirm } = useApp()
      const [form, setForm] = useState({
        vaultRoot: status?.vaultRoot || '',
        storageDir: status?.storageDir || 'dsh-memory',
      })
      const [settings, setSettings] = useState(status?.settings || {})
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState('')
      const [error, setError] = useState('')

      useEffect(() => {
        setForm({ vaultRoot: status?.vaultRoot || '', storageDir: status?.storageDir || 'dsh-memory' })
        setSettings(status?.settings || {})
      }, [status])

      const pickDirectory = async () => {
        setError('')
        setMessage('')
        try {
          const result = await api.call('pickVaultDirectory')
          if (result?.canceled) return
          if (result?.browsable) {
            setBrowseEntries(result.entries ?? [])
            setBrowseOpen(true)
            return
          }
          if (result?.path) setForm((previous) => ({ ...previous, vaultRoot: result.path }))
        } catch (pickError) {
          setError(pickError.message)
        }
      }

      const [browseOpen, setBrowseOpen] = useState(false)
      const [browseEntries, setBrowseEntries] = useState([])

      const browseBlock = browseOpen
        ? h(
            'div',
            { className: 'om-card', style: { marginTop: 10 } },
            h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.browseFolders),
            browseEntries.length === 0
              ? h('div', { className: 'om-note' }, t.browseEmpty)
              : h(
                  'div',
                  { className: 'om-list-plain' },
                  browseEntries
                    .filter((entry) => !entry.hidden)
                    .map((entry) =>
                      h(
                        'div',
                        { key: entry.path, className: 'om-row', style: { padding: '4px 0' } },
                        h('span', { className: 'om-mono' }, entry.name),
                        h(
                          Button,
                          { kind: 'ghost', onClick: () => setForm((previous) => ({ ...previous, vaultRoot: entry.path })) },
                          t.useFolder,
                        ),
                      ),
                    ),
                ),
            h(Button, { kind: 'ghost', onClick: () => setBrowseOpen(false) }, t.close),
          )
        : null

      const saveConfig = async () => {
        setBusy(true)
        setError('')
        setMessage('')
        try {
          const result = await api.call('setConfig', form)
          setMessage(result.note || t.configSaved)
        } catch (configError) {
          setError(configError.message)
        } finally {
          setBusy(false)
        }
      }

      const saveRuntime = async () => {
        setBusy(true)
        setError('')
        setMessage('')
        try {
          await api.call('updateSettings', settings)
          setMessage(t.settingsSaved)
          onChanged && onChanged()
        } catch (settingsError) {
          setError(settingsError.message)
        } finally {
          setBusy(false)
        }
      }

      const initialize = async () => {
        setBusy(true)
        setError('')
        setMessage('')
        try {
          await api.call('initialize')
          setMessage(t.saved)
          onChanged && onChanged()
        } catch (initError) {
          setError(initError.message)
        } finally {
          setBusy(false)
        }
      }

      const patchSettings = (patch) => setSettings((previous) => ({ ...previous, ...patch }))
      const patchRecall = (name, value) =>
        setSettings((previous) => ({ ...previous, recall: { ...(previous.recall || {}), [name]: value } }))
      const recall = settings.recall || {}

      return h(
        'div',
        null,
        h(ErrorNote, null, error),
        message ? h('div', { className: 'om-toast', 'data-tone': 'ok' }, message) : null,
        h(
          'div',
          { className: 'om-card' },
          h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.vaultRoot),
          h(
            Field,
            { label: t.vaultRoot },
            h(TextInput, {
              value: form.vaultRoot,
              onChange: (value) => setForm((previous) => ({ ...previous, vaultRoot: value })),
            }),
          ),
          h(
            'div',
            { className: 'om-toolbar' },
            h(Button, { onClick: pickDirectory }, t.pickDir),
            h(Button, { kind: 'primary', onClick: saveConfig, disabled: busy }, t.saveConfig),
            h(Button, { onClick: initialize, disabled: busy }, t.initDir),
          ),
          h(
            Field,
            { label: t.storageDir },
            h(TextInput, {
              value: form.storageDir,
              onChange: (value) => setForm((previous) => ({ ...previous, storageDir: value })),
            }),
          ),
          h(Note, null, t.storageNote),
          browseBlock,
        ),
        h(
          'div',
          { className: 'om-card' },
          h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.settingsTitle),
          h(Note, null, t.dataLanguageNote),
          h(Switch, {
            checked: recall.profile,
            onChange: (value) => patchRecall('profile', value),
            label: `${t.profile} · ${t.recallToggle}`,
          }),
          h(Switch, {
            checked: recall.knowledge,
            onChange: (value) => patchRecall('knowledge', value),
            label: `${t.knowledge} · ${t.recallToggle}`,
          }),
          h(Switch, {
            checked: recall.memory,
            onChange: (value) => patchRecall('memory', value),
            label: `${t.memory} · ${t.recallToggle}`,
          }),
          h(Switch, {
            checked: settings.autoProfileInjection,
            onChange: (value) => patchSettings({ autoProfileInjection: value }),
            label: t.autoProfile,
          }),
          h(Switch, {
            checked: settings.crossProjectSearch,
            onChange: (value) => patchSettings({ crossProjectSearch: value }),
            label: t.crossProject,
          }),
          h(Switch, {
            checked: settings.writeConfirm,
            onChange: (value) => patchSettings({ writeConfirm: value }),
            label: t.writeConfirmSwitch,
          }),
          h(Switch, {
            checked: settings.semanticMatch,
            onChange: (value) => patchSettings({ semanticMatch: value }),
            label: t.semantic,
          }),
          h(Switch, {
            checked: settings.autoRecall,
            onChange: (value) => patchSettings({ autoRecall: value }),
            label: t.autoRecall,
          }),
          h(Note, null, t.autoRecallNote),
          h(Switch, {
            checked: settings.autoRecallKnowledge,
            onChange: (value) => patchSettings({ autoRecallKnowledge: value }),
            label: t.autoRecallKnowledge,
          }),
          h(Switch, {
            checked: settings.autoRecallMemory,
            onChange: (value) => patchSettings({ autoRecallMemory: value }),
            label: t.autoRecallMemory,
          }),
          h(
            'div',
            { className: 'om-grid', style: { marginTop: 10 } },
            h(
              Field,
              { label: t.autoRecallMinScore },
              h(TextInput, {
                type: 'number',
                value: settings.autoRecallMinScore,
                onChange: (value) => patchSettings({ autoRecallMinScore: Number(value) }),
              }),
            ),
            h(
              Field,
              { label: t.autoRecallLimit },
              h(TextInput, {
                type: 'number',
                value: settings.autoRecallLimit,
                onChange: (value) => patchSettings({ autoRecallLimit: Number(value) }),
              }),
            ),
            h(
              Field,
              { label: t.autoRecallMaxChars },
              h(TextInput, {
                type: 'number',
                value: settings.autoRecallMaxChars,
                onChange: (value) => patchSettings({ autoRecallMaxChars: Number(value) }),
              }),
            ),
          ),
          h(Switch, {
            checked: settings.indexPage,
            onChange: (value) => patchSettings({ indexPage: value }),
            label: t.indexPage,
          }),
          h(Note, null, t.indexPageNote),
          h(
            'div',
            { className: 'om-grid', style: { marginTop: 10 } },
            h(
              Field,
              { label: t.maxResults },
              h(TextInput, {
                type: 'number',
                value: settings.maxResults,
                onChange: (value) => patchSettings({ maxResults: Number(value) }),
              }),
            ),
            h(
              Field,
              { label: t.resultDetailLength },
              h(TextInput, {
                type: 'number',
                value: settings.searchDetailChars ?? 1200,
                onChange: (value) => patchSettings({ searchDetailChars: Number(value) }),
              }),
            ),
            h(
              Field,
              { label: t.promptBudget },
              h(TextInput, {
                type: 'number',
                value: settings.profilePromptBudget,
                onChange: (value) => patchSettings({ profilePromptBudget: Number(value) }),
              }),
            ),
          ),
          h('div', { className: 'om-section-title' }, t.embeddingTitle),
          h(Switch, {
            checked: settings.embeddingEnabled,
            onChange: (value) => patchSettings({ embeddingEnabled: value }),
            label: t.embeddingEnable,
          }),
          h(Note, null, t.embeddingNote),
          h(
            Field,
            { label: t.embeddingBaseUrl },
            h(TextInput, {
              value: settings.embeddingBaseUrl || '',
              placeholder: t.embeddingBaseUrlPlaceholder,
              onChange: (value) => patchSettings({ embeddingBaseUrl: value }),
            }),
          ),
          h(
            'div',
            { className: 'om-grid' },
            h(
              Field,
              { label: t.embeddingModel },
              h(TextInput, {
                value: settings.embeddingModel || '',
                onChange: (value) => patchSettings({ embeddingModel: value }),
              }),
            ),
            h(
              Field,
              { label: t.embeddingApiKey },
              h(TextInput, {
                type: 'password',
                value: settings.embeddingApiKey || '',
                onChange: (value) => patchSettings({ embeddingApiKey: value }),
              }),
            ),
            h(Note, null, t.embeddingApiKeyNote),
            h(
              Button,
              {
                kind: 'ghost',
                disabled: busy || !(settings.embeddingApiKey || ''),
                onClick: async () => {
                  if (!(await askConfirm(t.clearApiKeyConfirm))) return
                  patchSettings({ embeddingApiKey: '' })
                  await api.call('updateSettings', { embeddingApiKey: '' })
                  if (typeof notify === 'function') notify(t.apiKeyCleared, 'ok')
                  onChanged && onChanged()
                },
              },
              t.clearApiKey,
            ),
            h(
              Field,
              { label: t.embeddingWeight },
              h(TextInput, {
                type: 'number',
                value: settings.embeddingWeight,
                onChange: (value) => patchSettings({ embeddingWeight: Number(value) }),
              }),
            ),
            h(
              Field,
              { label: t.embeddingTimeout },
              h(TextInput, {
                type: 'number',
                value: settings.embeddingTimeoutMs,
                onChange: (value) => patchSettings({ embeddingTimeoutMs: Number(value) }),
              }),
            ),
          ),
          h(Button, { kind: 'primary', onClick: saveRuntime, disabled: busy }, t.save),
        ),
        h(
          'div',
          { className: 'om-card' },
          h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.statusTitle),
          h(
            'div',
            { className: 'om-kv' },
            [
              [t.vaultRoot, status?.vaultRoot || '—'],
              [t.pathField, status?.storageRoot || '—'],
              [t.layoutLabel, status?.layout || '—'],
              [t.autoProfile, status?.profilePromptActive ? t.statusOn : t.statusOff],
              [t.liveAgents, String(status?.liveAgents ?? 0)],
            ].map(([label, value]) => [
              h('span', { key: `${label}-l` }, label),
              h('b', { key: `${label}-v`, className: 'om-mono' }, String(value)),
            ]),
          ),
          status?.settingsError ? h(ErrorNote, null, status.settingsError) : null,
        ),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Logs tab                                                            */
    /* ------------------------------------------------------------------ */

    function EvolutionTab({ onChanged, externalRevision }) {
      const { api, t, notify } = useApp()
      const [state, reload] = useAsync(() => api.call('evolution'), [externalRevision])
      const [draft, setDraft] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')

      useEffect(() => {
        if (state.data?.settings) setDraft(state.data.settings)
      }, [state.data])

      const patch = (key) => (value) => setDraft((previous) => ({ ...previous, [key]: value }))

      const save = async () => {
        if (!draft) return
        setBusy(true)
        setError('')
        try {
          await api.call('updateSettings', draft)
          if (typeof notify === 'function') notify(t.saved, 'ok')
          await reload()
          onChanged && onChanged()
        } catch (saveError) {
          setError(saveError.message)
        } finally {
          setBusy(false)
        }
      }

      const act = async (method, params, doneText) => {
        setBusy(true)
        setError('')
        try {
          await api.call(method, params)
          if (typeof notify === 'function') notify(doneText, 'ok')
          await reload()
          onChanged && onChanged()
        } catch (actError) {
          setError(actError.message)
        } finally {
          setBusy(false)
        }
      }

      const board = draft || state.data?.settings
      const smartInfo = state.data?.smart
      const candidates = state.data?.candidates ?? []
      const autoProfile = state.data?.autoProfile ?? []
      const recent = state.data?.recent ?? []

      const runScan = async () => {
        setBusy(true)
        setError('')
        try {
          const result = await api.call('runEvolution', {})
          const smartCount = result?.smart && typeof result.smart.created === 'number' ? result.smart.created : 0
          if (typeof notify === 'function') notify(`${t.evolveRan} · ${t.smartReflectShort}: ${smartCount}`, 'ok')
          await reload()
          onChanged && onChanged()
        } catch (scanError) {
          setError(scanError.message)
        } finally {
          setBusy(false)
        }
      }

      const runProfileSynthesis = async () => {
        setBusy(true)
        setError('')
        try {
          const result = await api.call('synthesizeProfile')
          if (result.skipped === 'running') {
            if (typeof notify === 'function') notify(t.profileSynthesisRunning, '')
          } else if (result.skipped === 'no-records' || result.skipped === 'too-few-records') {
            if (typeof notify === 'function') notify(t.profileSynthesisSkipped, '')
          } else if (!result.ok) {
            const message = `${t.profileSynthesisFailed}: ${result.error || result.skipped || ''}`
            setError(message)
            if (typeof notify === 'function') notify(message, 'error')
          } else {
            if (typeof notify === 'function') {
              notify(`${t.profileSynthesized}: +${result.created} / ~${result.updated} · ${result.workspaces} ws`, 'ok')
            }
            await reload()
            onChanged && onChanged()
          }
        } catch (synthesisError) {
          setError(synthesisError.message)
        } finally {
          setBusy(false)
        }
      }

      return h(
        'div',
        null,
        h(ErrorNote, null, state.error || error),
        h(
          'div',
          { className: 'om-card' },
          h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.evolutionPolicy),
          h(Note, null, t.evolutionNote),
          board
            ? h(
                'div',
                null,
                h(Switch, { checked: board.autoCapture, onChange: patch('autoCapture'), label: t.autoCapture }),
                h(Switch, { checked: board.autoEvolve, onChange: patch('autoEvolve'), label: t.autoEvolve }),
                h(Switch, {
                  checked: board.autoProfileEvolution,
                  onChange: patch('autoProfileEvolution'),
                  label: t.autoProfileEvolution,
                }),
                h(Switch, {
                  checked: Boolean(board.profileSynthesis),
                  onChange: patch('profileSynthesis'),
                  label: t.profileSynthesis,
                }),
                h(Note, null, t.profileSynthesisNote),
                h(
                  'div',
                  { className: 'om-grid' },
                  h(
                    Field,
                    { label: t.profileSynthesisInterval },
                    h(TextInput, {
                      type: 'number',
                      value: board.profileSynthesisIntervalMinutes ?? 30,
                      onChange: (value) => patch('profileSynthesisIntervalMinutes')(Number(value)),
                    }),
                  ),
                  h(
                    Field,
                    { label: t.profileSynthesisMinRecords },
                    h(TextInput, {
                      type: 'number',
                      value: board.profileSynthesisMinRecords ?? 4,
                      onChange: (value) => patch('profileSynthesisMinRecords')(Number(value)),
                    }),
                  ),
                  h(
                    Field,
                    { label: t.profileSynthesisMaxRecords },
                    h(TextInput, {
                      type: 'number',
                      value: board.profileSynthesisMaxRecords ?? 60,
                      onChange: (value) => patch('profileSynthesisMaxRecords')(Number(value)),
                    }),
                  ),
                ),
                h(Switch, {
                  checked: board.autoKnowledgePromotion,
                  onChange: patch('autoKnowledgePromotion'),
                  label: t.autoKnowledgePromotion,
                }),
                h(Switch, {
                  checked: board.autoProjectByWorkspace,
                  onChange: patch('autoProjectByWorkspace'),
                  label: t.autoProjectByWorkspace,
                }),
                h(Switch, {
                  checked: board.smartEvolution,
                  onChange: patch('smartEvolution'),
                  label: t.smartEvolution,
                }),
                h(Note, null, t.smartEvolutionNote),
                h(
                  'div',
                  { className: 'om-grid' },
                  h(
                    Field,
                    { label: t.smartProvider },
                    h(TextInput, {
                      value: board.smartProvider ?? '',
                      onChange: patch('smartProvider'),
                    }),
                  ),
                  h(
                    Field,
                    { label: t.smartModel },
                    h(TextInput, {
                      value: board.smartModel ?? '',
                      onChange: patch('smartModel'),
                    }),
                  ),
                ),
                smartInfo
                  ? h(
                      'div',
                      { className: 'om-meta', style: { marginBottom: 8 } },
                      h('span', null, `${t.smartActiveModel}: ${smartInfo.activeModel || '—'}`),
                      h(
                        Badge,
                        { tone: smartInfo.serviceAvailable ? 'ok' : 'error' },
                        smartInfo.serviceAvailable ? t.statusOn : t.smartModelUnavailable,
                      ),
                    )
                  : null,
                h(Note, null, t.smartScanNote),
              )
            : h('div', { className: 'om-note' }, t.loading),
          h(
            'div',
            { className: 'om-toolbar', style: { marginBottom: 0 } },
            h(Button, { kind: 'primary', onClick: save, disabled: busy || !draft }, t.save),
            h(Button, { onClick: runScan, disabled: busy }, t.evolveNow),
            h(Button, { onClick: runProfileSynthesis, disabled: busy }, t.synthesizeProfile),
          ),
        ),
        h(
          'div',
          { className: 'om-card' },
          h(
            'div',
            { className: 'om-row-between' },
            h('span', { className: 'om-section-title', style: { margin: 0 } }, t.pendingProposals),
            h(Badge, { tone: candidates.length > 0 ? 'brand' : undefined }, String(candidates.length)),
          ),
          candidates.length === 0
            ? h('div', { className: 'om-note', style: { marginTop: 10 } }, t.noProposals)
            : candidates.map((candidate) =>
                h(
                  'div',
                  { key: candidate.path, className: 'om-card', style: { marginTop: 10 } },
                  h('span', { className: 'om-item-title' }, candidate.title),
                  h('div', { className: 'om-item-sum' }, candidate.summary),
                  h('div', { className: 'om-meta' }, h('span', { className: 'om-mono' }, candidate.path)),
                  h(
                    'div',
                    { className: 'om-toolbar', style: { marginTop: 10, marginBottom: 0 } },
                    h(
                      Button,
                      {
                        kind: 'primary',
                        disabled: busy,
                        onClick: () => act('acceptProposal', { path: candidate.path }, t.proposalAccepted),
                      },
                      t.accept,
                    ),
                    h(
                      Button,
                      {
                        kind: 'danger',
                        disabled: busy,
                        onClick: () => act('rejectProposal', { path: candidate.path }, t.proposalRejected),
                      },
                      t.reject,
                    ),
                  ),
                ),
              ),
        ),
        h(
          'div',
          { className: 'om-card' },
          h(
            'div',
            { className: 'om-row-between' },
            h('span', { className: 'om-section-title', style: { margin: 0 } }, t.autoProfileTitle),
            h(Badge, null, String(autoProfile.length)),
          ),
          autoProfile.length === 0
            ? h('div', { className: 'om-note', style: { marginTop: 10 } }, t.noAutoProfile)
            : autoProfile.map((profile) =>
                h(
                  'div',
                  { key: profile.path, className: 'om-card', style: { marginTop: 10 } },
                    h(
                      'div',
                      { className: 'om-row-between' },
                      h('span', { className: 'om-item-title' }, profile.title),
                      h(Badge, { tone: 'warn' }, profile.source === 'profile-synthesis' ? t.synthesizedBadge : t.autoEvolved),
                    ),
                  h('div', { className: 'om-item-sum' }, profile.summary),
                  h('div', { className: 'om-meta' }, h('span', { className: 'om-mono' }, profile.path)),
                ),
              ),
        ),
        h(
          'div',
          { className: 'om-card' },
          h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.recentEvolution),
          recent.length === 0
            ? h('div', { className: 'om-note' }, t.evolutionEmpty)
            : h(
                'div',
                { className: 'om-log' },
                recent.map((entry, index) => h('div', { key: index }, `${entry.day}  ${entry.line}`)),
              ),
        ),
      )
    }

    function ManageTab({ onChanged, externalRevision }) {
      const { api, t, notify, askConfirm, askPrompt, writeConfirm } = useApp()
      const [tagScopeAll, setTagScopeAll] = useState(false)
      const [dashboardState, reloadDashboard] = useAsync(() => api.call('dashboard'), [externalRevision])
      const [tagsState, reloadTags] = useAsync(
        () => api.call('tags', { scope: tagScopeAll ? 'all' : 'current' }),
        [externalRevision, tagScopeAll],
      )
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const fileInput = useRef(null)

      const refreshAll = () => {
        void reloadDashboard()
        void reloadTags()
        onChanged && onChanged()
      }

      const exportAll = async () => {
        setBusy(true)
        setError('')
        try {
          const { bundle, filename } = await api.call('exportAll')
          if (downloadJson(filename, bundle)) {
            if (typeof notify === 'function') notify(t.backupExported, 'ok')
          } else {
            setError(t.exportFailed)
          }
        } catch (exportError) {
          setError(exportError.message)
        } finally {
          setBusy(false)
        }
      }

      const importFile = async (event) => {
        const file = event.target && event.target.files ? event.target.files[0] : null
        if (event.target) event.target.value = ''
        if (!file) return
        setBusy(true)
        setError('')
        try {
          const text = await file.text()
          const bundle = JSON.parse(text)
          const preview = await api.call('importAll', { bundle, confirm: !writeConfirm })
          if (preview.needsConfirmation) {
            const extra = preview.preview.hasSettings ? ' · settings' : ''
            const confirmed = await askConfirm(
              `${t.restoreConfirm}\n${preview.preview.files} files · ${preview.preview.projects} projects${extra}`,
            )
            if (!confirmed) return
            await api.call('importAll', { bundle, confirm: true })
          }
          if (typeof notify === 'function') notify(t.restoreDone, 'ok')
          refreshAll()
        } catch (importError) {
          setError(importError.message)
        } finally {
          setBusy(false)
        }
      }

      const renameTag = async (item) => {
        const next = await askPrompt(t.renameTagPrompt, item.tag)
        if (!next || next.trim() === '' || next.trim() === item.tag) return
        setBusy(true)
        setError('')
        try {
          const params = {
            library: item.library,
            from: item.tag,
            to: next.trim(),
            scope: tagScopeAll ? 'all' : 'current',
          }
          const preview = await api.call('renameTag', { ...params, confirm: !writeConfirm })
          if (preview.needsConfirmation) {
            if (!(await askConfirm(`${t.confirmRenameTag}\n#${item.tag} → #${next.trim()}`))) {
              setBusy(false)
              return
            }
            await api.call('renameTag', { ...params, confirm: true })
          }
          if (typeof notify === 'function') notify(t.tagRenamed, 'ok')
          refreshAll()
        } catch (renameError) {
          setError(renameError.message)
        } finally {
          setBusy(false)
        }
      }

      const removeTag = async (item) => {
        if (writeConfirm && !(await askConfirm(`${t.removeTagConfirm}\n#${item.tag}`))) return
        setBusy(true)
        setError('')
        try {
          const params = { library: item.library, tag: item.tag, scope: tagScopeAll ? 'all' : 'current' }
          const preview = await api.call('removeTag', { ...params, confirm: !writeConfirm })
          if (preview.needsConfirmation) {
            await api.call('removeTag', { ...params, confirm: true })
          }
          if (typeof notify === 'function') notify(t.tagRemoved, 'ok')
          refreshAll()
        } catch (removeError) {
          setError(removeError.message)
        } finally {
          setBusy(false)
        }
      }

      const rebuildIndex = async () => {
        setBusy(true)
        setError('')
        try {
          const result = await api.call('refreshIndex')
          if (typeof notify === 'function') {
            notify(result && result.skipped === 'disabled' ? t.indexDisabled : t.indexRebuilt, 'ok')
          }
          refreshAll()
        } catch (indexError) {
          setError(indexError.message)
        } finally {
          setBusy(false)
        }
      }

      const rebuildEmbeddings = async () => {
        setBusy(true)
        setError('')
        try {
          const result = await api.call('rebuildEmbeddings')
          if (result.enabled === false) {
            if (typeof notify === 'function') notify(t.embeddingDisabled, 'error')
            else setError(t.embeddingDisabled)
          } else if (result.error) {
            const message = !result.configured
              ? t.embeddingNotConfiguredShort
              : `${t.embeddingWarmFailed}: ${result.error}`
            if (typeof notify === 'function') notify(message, 'error')
            else setError(message)
          } else if (typeof notify === 'function') {
            notify(`${t.embeddingWarmed}: +${result.added} / ${result.cached} / ${result.total}`, 'ok')
          }
          refreshAll()
        } catch (embeddingError) {
          setError(embeddingError.message)
        } finally {
          setBusy(false)
        }
      }

      const totals = dashboardState.data?.totals
      const projects = dashboardState.data?.projects ?? []
      const tags = tagsState.data?.tags ?? []
      const cards = totals
        ? [
            [t.statProjects, totals.projects],
            [t.statActiveProjects, totals.activeProjects],
            [t.statProfile, totals.profile],
            [t.statAutoProfile, totals.profileAuto],
            [t.statKnowledge, totals.knowledge],
            [t.statMemory, totals.memory],
            [t.statCandidates, totals.candidates],
          ]
        : []

      return h(
        'div',
        null,
        h(ErrorNote, null, error || dashboardState.error || tagsState.error),
        h(
          'div',
          { className: 'om-card' },
          h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.dashboardTitle),
          h(Note, null, t.dashboardNote),
          totals
            ? h(
                'div',
                { className: 'om-grid' },
                cards.map(([label, value]) =>
                  h(
                    'div',
                    { key: label, className: 'om-card', style: { marginBottom: 0 } },
                    h('div', { className: 'om-label' }, label),
                    h('div', { className: 'om-item-title', style: { marginTop: 4 } }, String(value)),
                  ),
                ),
              )
            : h('div', { className: 'om-note' }, t.loading),
          projects.length > 0
            ? h(
                'div',
                { style: { marginTop: 12 } },
                h('div', { className: 'om-section-title' }, t.perProject),
                projects.map((project) =>
                  h(
                    'div',
                    { key: project.id, className: 'om-row-between', style: { padding: '4px 0' } },
                    h('span', { className: 'om-item-title' }, project.title),
                    h(
                      'span',
                      { className: 'om-meta', style: { marginTop: 0 } },
                      `${t.statKnowledge} ${project.knowledge} · ${t.statMemory} ${project.memory} · ${t.statCandidates} ${project.candidates}`,
                    ),
                  ),
                ),
              )
            : null,
        ),
        h(
          'div',
          { className: 'om-card' },
          h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.backupTitle),
          h(Note, null, t.backupNote),
          h(
            'div',
            { className: 'om-toolbar' },
            h(Button, { kind: 'primary', onClick: exportAll, disabled: busy }, t.exportAll),
            h(Button, { onClick: () => fileInput.current && fileInput.current.click(), disabled: busy }, t.importAll),
            h('input', {
              type: 'file',
              accept: '.json,application/json',
              ref: fileInput,
              style: { display: 'none' },
              onChange: importFile,
            }),
          ),
        ),
        h(
          'div',
          { className: 'om-card' },
          h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.indexPage),
          h(Note, null, t.indexPageNote),
          h(Button, { onClick: rebuildIndex, disabled: busy }, t.rebuildIndex),
        ),
        h(
          'div',
          { className: 'om-card' },
          h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.embeddingTitle),
          h(Note, null, t.embeddingWarmNote),
          h(Button, { onClick: rebuildEmbeddings, disabled: busy }, t.embeddingRebuild),
        ),
        h(
          'div',
          { className: 'om-card' },
          h('div', { className: 'om-section-title', style: { marginTop: 0 } }, t.tagManager),
          h(Note, null, t.tagManagerNote),
          h(Switch, { checked: tagScopeAll, onChange: setTagScopeAll, label: t.tagScopeAll }),
          tags.length === 0
            ? h('div', { className: 'om-note' }, t.noTags)
            : h(
                'div',
                { className: 'om-toolbar' },
                tags.slice(0, 60).map((item) =>
                  h(
                    'span',
                    { key: `${item.library}:${item.tag}`, className: 'om-row', style: { gap: 4 } },
                    h(Badge, null, `#${item.tag} · ${item.count}`),
                    h(Button, { kind: 'ghost', disabled: busy, onClick: () => renameTag(item) }, t.renameTag),
                    h(Button, { kind: 'ghost', disabled: busy, onClick: () => removeTag(item) }, t.removeTag),
                  ),
                ),
              ),
        ),
        h('div', { className: 'om-note' }, t.externalRefreshNote),
      )
    }

    function LogsTab({ externalRevision }) {
      const { api, t } = useApp()
      const [state, reload] = useAsync(() => api.call('logs', { limit: 300 }), [externalRevision])
      const entries = state.data?.entries ?? []
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'om-toolbar' },
          h(Button, { onClick: () => void reload() }, t.refresh),
          h(Badge, null, String(entries.length)),
        ),
        h(ErrorNote, null, state.error),
        state.loading && !state.data ? h('div', { className: 'om-note' }, t.loading) : null,
        !state.loading && entries.length === 0 ? h(Empty, { title: t.logsEmpty }) : null,
        entries.length > 0
          ? h(
              'div',
              { className: 'om-card' },
              h(
                'div',
                { className: 'om-log' },
                entries.map((entry, index) => h('div', { key: index }, `${entry.day}  ${entry.line}`)),
              ),
            )
          : null,
      )
    }

    /* ------------------------------------------------------------------ */
    /* Panel                                                               */
    /* ------------------------------------------------------------------ */

    function downloadJson(filename, value) {
      try {
        const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = filename || 'dsh-memory.json'
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        setTimeout(() => URL.revokeObjectURL(url), 2000)
        return true
      } catch {
        return false
      }
    }

    const LAYOUT_COPY = {
      'not-configured': ['notConfigured', 'notConfiguredHint'],
      'vault-missing': ['vaultMissing', 'vaultMissingHint'],
      'needs-init': ['needsInit', 'needsInitHint'],
      error: ['layoutError', 'layoutErrorHint'],
    }

    function Panel({ ctx, translate }) {
      const [localeRevision, setLocaleRevision] = useState(0)
      const [tab, setTab] = useState('profile')
      const [toast, setToast] = useState(null)
      const [dialog, setDialog] = useState(null)
      const dialogResolveRef = useRef(null)
      const [refreshToken, setRefreshToken] = useState(0)
      const [externalRevision, setExternalRevision] = useState(0)
      const lastRevisionRef = useRef(-1)

      const askConfirm = useCallback(
        (message, options = {}) =>
          new Promise((resolve) => {
            dialogResolveRef.current = resolve
            setDialog({ kind: 'confirm', message, title: options.title, confirmLabel: options.confirmLabel })
          }),
        [],
      )
      const askPrompt = useCallback(
        (message, defaultValue = '', options = {}) =>
          new Promise((resolve) => {
            dialogResolveRef.current = resolve
            setDialog({ kind: 'prompt', message, defaultValue, title: options.title })
          }),
        [],
      )
      const finishDialog = useCallback((result) => {
        const resolve = dialogResolveRef.current
        dialogResolveRef.current = null
        setDialog(null)
        if (typeof resolve === 'function') resolve(result)
      }, [])

      useEffect(() => {
        try {
          const locale = ctx.get('locale')
          if (!locale || typeof locale.subscribe !== 'function') return undefined
          return locale.subscribe(() => setLocaleRevision((value) => value + 1))
        } catch {
          return undefined
        }
      }, [ctx])

      const lang = useMemo(() => detectLang(ctx), [ctx, localeRevision])
      const t = useMemo(() => buildDictionary(lang, translate), [lang, translate, localeRevision])

      /** Translates known Host error codes so failures follow the active language. */
      const api = useMemo(
        () => ({
          call: async (method, params) => {
            try {
              return await call(method, params)
            } catch (error) {
              const key = error && error.code ? `err_${error.code}` : ''
              if (key && t[key]) {
                const translated = new Error(t[key])
                translated.code = error.code
                throw translated
              }
              throw error
            }
          },
        }),
        [t],
      )

      const [state, reload] = useAsync(() => api.call('getState'), [refreshToken])
      const hostLanguageRef = useRef('')

      // Keep host-generated data, logs, prompts and recall text in the active
      // interface language. The Host persists this in settings.uiLanguage.
      useEffect(() => {
        const current = state.data?.status?.settings?.uiLanguage
        if (!current || current === lang || hostLanguageRef.current === lang) return
        hostLanguageRef.current = lang
        api
          .call('setUiLanguage', { language: lang })
          .then((result) => {
            // Refresh status so the Settings form does not save a stale
            // uiLanguage value back on its next Save.
            if (result && result.changed) setRefreshToken((value) => value + 1)
          })
          .catch(() => {
            hostLanguageRef.current = ''
          })
      }, [state.data, lang, api])

      // Follow changes made outside the panel (e.g. edits in Obsidian) while the
      // panel is open. The Host bumps the revision on writes and filesystem events.
      useEffect(() => {
        const value = state.data?.status?.revision
        if (typeof value === 'number') lastRevisionRef.current = value
      }, [state.data])

      useEffect(() => {
        let cancelled = false
        const tick = async () => {
          try {
            const result = await call('revision')
            const value = Number(result?.revision ?? 0)
            if (lastRevisionRef.current === -1) {
              lastRevisionRef.current = value
              return
            }
            if (value !== lastRevisionRef.current) {
              lastRevisionRef.current = value
              if (!cancelled) {
                setExternalRevision((current) => current + 1)
                setRefreshToken((current) => current + 1)
              }
            }
          } catch {
            /* transient polling failures are ignored */
          }
        }
        void tick()
        const timer = setInterval(() => {
          void tick()
        }, 4000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [])

      const notify = useCallback((message, tone) => {
        setToast({ message, tone })
        setTimeout(() => setToast(null), 4000)
      }, [])

      const status = state.data?.status
      const app = useMemo(
        () => ({ api, t, lang, ctx, notify, askConfirm, askPrompt, writeConfirm: status?.settings?.writeConfirm !== false }),
        [api, t, lang, ctx, notify, askConfirm, askPrompt, status?.settings?.writeConfirm],
      )

      const projects = state.data?.projects ?? []
      const activeProject = state.data?.active ?? null
      const facets = state.data?.facets ?? []
      const onChanged = useCallback(() => setRefreshToken((value) => value + 1), [])
      const ready = Boolean(status && status.configured && status.layout === 'ready')

      const tabs = [
        { id: 'profile', label: t.tabProfile },
        { id: 'projects', label: t.tabProjects },
        { id: 'project', label: t.tabProject },
        { id: 'evolution', label: t.tabEvolution },
        { id: 'manage', label: t.tabManage },
        { id: 'settings', label: t.tabSettings },
        { id: 'logs', label: t.tabLogs },
      ]

      let body
      if (state.loading && !state.data) {
        body = h('div', { className: 'om-note' }, t.loading)
      } else if (state.error) {
        body = h(ErrorNote, null, `${t.loadFailed}: ${state.error}`)
      } else if (!ready) {
        const copy = LAYOUT_COPY[status?.layout] || LAYOUT_COPY.error
        body = h(
          'div',
          null,
          h(Empty, { title: t[copy[0]], hint: t[copy[1]] }),
          status?.settingsError ? h(ErrorNote, null, status.settingsError) : null,
          h(SettingsTab, { status: status || {}, onChanged }),
        )
      } else if (tab === 'profile') {
        body = h(ProfileTab, { facets, onChanged, externalRevision })
      } else if (tab === 'projects') {
        body = h(ProjectsTab, { projects, activeProject, onChanged })
      } else if (tab === 'project') {
        body = h(ProjectTab, {
          project: activeProject,
          facets,
          onChanged,
          externalRevision,
          crossProject: Boolean(status?.settings?.crossProjectSearch),
        })
      } else if (tab === 'evolution') {
        body = h(EvolutionTab, { onChanged, externalRevision })
      } else if (tab === 'manage') {
        body = h(ManageTab, { onChanged, externalRevision })
      } else if (tab === 'settings') {
        body = h(SettingsTab, { status, onChanged })
      } else {
        body = h(LogsTab, { externalRevision })
      }

      const currentTab = tabs.find((item) => item.id === tab) || tabs[0]
      const aside = ready
        ? h(
            'aside',
            { className: 'om-aside' },
            h(
              'div',
              { className: 'om-aside-section' },
              h('div', { className: 'om-aside-title' }, t.title),
              h('div', { className: 'om-aside-text' }, t.subtitle),
              h(
                'div',
                { className: 'om-aside-meta' },
                h('span', null, t.statusTitle),
                h(Badge, { tone: 'ok' }, 'ready'),
              ),
              status?.storageRoot ? h('div', { className: 'om-aside-text', style: { marginTop: 8 } }, status.storageRoot) : null,
              h('div', { className: 'om-aside-meta' }, h('span', null, 'v1.7.11')),
            ),
            h(
              'div',
              { className: 'om-aside-section' },
              h('div', { className: 'om-aside-title' }, t.dashboardTitle),
              h('div', { className: 'om-aside-text' }, t.dashboardNote),
              h(
                Button,
                { kind: 'primary', onClick: () => setTab('manage'), style: { marginTop: 10 } },
                t.tabManage,
              ),
            ),
          )
        : null

      return h(
        AppContext.Provider,
        { value: app },
        h(
          'div',
          { className: 'om-root' },
          h('style', null, CSS),
          h(
            'div',
            { className: 'om-crumb' },
            h('span', null, t.title),
            h('span', { className: 'om-crumb-sep' }, '/'),
            h('span', { className: 'om-crumb-current' }, currentTab.label),
          ),
          h(
            'div',
            { className: 'om-header-row' },
            h(
              'div',
              null,
              h('div', { className: 'om-title' }, t.title),
              h('div', { className: 'om-sub' }, status?.storageRoot || t.subtitle),
            ),
            h(
              'div',
              { className: 'om-header-actions' },
              ready && activeProject
                ? h(Badge, { tone: 'brand' }, activeProject.title)
                : ready
                  ? h(Badge, { tone: 'warn' }, t.noProject)
                  : null,
              h(
                Button,
                {
                  kind: 'ghost',
                  className: 'om-icon-btn',
                  onClick: () => setRefreshToken((value) => value + 1),
                  title: t.refresh,
                  ariaLabel: t.refresh,
                },
                '↻',
              ),
            ),
          ),
          ready
            ? h(
                'nav',
                { className: 'om-tabs', role: 'tablist' },
                tabs.map((item) =>
                  h(
                    'button',
                    {
                      key: item.id,
                      className: 'om-tab',
                      role: 'tab',
                      'aria-selected': tab === item.id,
                      'data-active': tab === item.id ? 'true' : 'false',
                      onClick: () => setTab(item.id),
                    },
                    item.label,
                  ),
                ),
              )
            : null,
          h(
            'div',
            { className: 'om-body' },
            aside
              ? h('div', { className: 'om-page' }, h('div', { className: 'om-main' }, body), aside)
              : body,
          ),
          toast
            ? h(
                'div',
                { className: 'om-toast', 'data-tone': toast.tone, role: 'status', 'aria-live': 'polite' },
                toast.message,
              )
            : null,
          dialog ? h(DialogHost, { dialog, onDone: finishDialog }) : null,
        ),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Plugin                                                              */
    /* ------------------------------------------------------------------ */

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        // Register the panel dictionaries with the Host-client locale service, so
        // the plugin follows Settings → General → Language (zh / en and every
        // other locale falls back to English through the service's fallback chain).
        let translate = null
        try {
          const locale = ctx.get('locale')
          if (locale && typeof locale.register === 'function') {
            const disposers = []
            try {
              disposers.push(locale.register(LOCALE_NAMESPACE, 'zh', STRINGS.zh))
              disposers.push(locale.register(LOCALE_NAMESPACE, 'en', STRINGS.en))
              if (typeof ctx.effect === 'function') {
                ctx.effect(() => () => {
                  for (const dispose of disposers) {
                    try {
                      if (typeof dispose === 'function') dispose()
                    } catch {
                      /* ignore a late disposal */
                    }
                  }
                })
              }
              if (typeof locale.bind === 'function') translate = locale.bind(LOCALE_NAMESPACE)
            } catch {
              for (const dispose of disposers) {
                try {
                  if (typeof dispose === 'function') dispose()
                } catch {
                  /* ignore */
                }
              }
              translate = null
            }
          }
        } catch {
          translate = null
        }
        // Keep host-generated data/logs/prompts in the interface language even
        // when the panel has never been opened.
        try {
          const syncLanguage = () => {
            try {
              call('setUiLanguage', { language: detectLang(ctx) }).catch(() => {})
            } catch {
              /* ignore a failed sync */
            }
          }
          syncLanguage()
          const locale = ctx.get('locale')
          if (locale && typeof locale.subscribe === 'function') {
            const disposeLocale = locale.subscribe(() => syncLanguage())
            if (typeof disposeLocale === 'function' && typeof ctx.effect === 'function') ctx.effect(() => disposeLocale)
          }
        } catch {
          /* language sync is best effort */
        }
        const label = () => {
          try {
            if (typeof translate === 'function') {
              const value = translate('sidebarLabel')
              if (value && value !== 'sidebarLabel') return value
            }
          } catch {
            /* fall back to the local dictionary */
          }
          return detectLang(ctx) === 'zh' ? 'Obsidian 记忆库' : 'Obsidian memory'
        }
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 40, label }, SidebarIcon),
        )
        const panelSlot = () => renderPanel(ctx, translate)
        panelSlot[PanelSymbol] = Panel
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: PANEL_ID }, panelSlot),
        )
        // Cordis accepts only void / a disposer function / an effect as an
        // effect result; never return a plain object from apply().
      },
    }
  },
})
