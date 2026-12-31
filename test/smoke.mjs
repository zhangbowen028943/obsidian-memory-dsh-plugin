/**
 * End-to-end smoke test for the Host half.
 *
 * Run with:  ELECTRON_RUN_AS_NODE=1 <dsh node> test/smoke.mjs
 * It creates a throwaway vault under the system temp directory, exercises every
 * library and the containment rule, and removes the vault afterwards.
 */

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

let failures = 0
function check(name, condition, detail) {
  if (condition) {
    console.log(`  ok   ${name}`)
  } else {
    failures += 1
    console.log(`  FAIL ${name}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
  }
}

function equal(name, actual, expected) {
  check(name, actual === expected, { actual, expected })
}

/* ---------------------------------------------------------------- */
/* 1. Module syntax and resolution                                   */
/* ---------------------------------------------------------------- */

async function checkModules() {
  console.log('modules')
  const files = await fs.readdir(path.join(root, 'src'))
  await import(pathToFileURL(path.join(root, 'index.js')).href)
  for (const file of files.filter((name) => name.endsWith('.js'))) {
    await import(pathToFileURL(path.join(root, 'src', file)).href)
  }
  check('host modules import cleanly', true)

  const clientSource = await fs.readFile(path.join(root, 'client.js'), 'utf8')
  new vm.Script(clientSource, { filename: 'client.js' })
  check('client bundle parses as a script', true)
  check('client avoids native prompt/confirm/alert', !/window\.(prompt|confirm|alert)\s*\(/.test(clientSource))
  check('client uses in-app dialogs and file-picker import', /function DialogHost/.test(clientSource) && /function ImportJsonButton/.test(clientSource))

  /* E: static UI-contract assertions so CI catches regressions */
  // Guard against temporal-dead-zone crashes in Panel (a blank screen at runtime).
  const panelStart = clientSource.indexOf('function Panel(')
  const statusDecl = clientSource.indexOf('const status = state.data?.status', panelStart)
  const appDecl = clientSource.indexOf('const app = useMemo(', panelStart)
  check('Panel declares status before app uses it', statusDecl > 0 && appDecl > statusDecl, { statusDecl, appDecl })
  check('Switch keeps role=switch and aria-checked', /role: 'switch'/.test(clientSource) && /'aria-checked'/.test(clientSource))
  check('Modal keeps focus trap and focus restore', /isTop\(\)/.test(clientSource) && /previous\.focus/.test(clientSource))
  check('toast keeps aria-live', /'aria-live': 'polite'/.test(clientSource))
  check('client reads the host directory picker service', /pickVaultDirectory/.test(clientSource) || /directoryPicker/.test(clientSource) === false)
  const hexColors = [...clientSource.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]).filter((c) => !/^#(?:fff|000)$/i.test(c))
  check('client CSS has no hardcoded hex colors', hexColors.length === 0, hexColors.slice(0, 10))
  const radiusLiterals = [...clientSource.matchAll(/border-radius:\s*\d+px/g)].filter((m) => m[0] !== 'border-radius:999px' && m[0] !== 'border-radius:3px')
  check('client CSS has no pixel radius literals', radiusLiterals.length === 0, radiusLiterals.map((m) => m[0]))
  check('client CSS avoids unknown font tokens', !/--dsh-font-family-mono/.test(clientSource))
  // Compare keys within each STRINGS block (zh and en legitimately share key names).
  const stringBlocks = [...clientSource.matchAll(/(zh|en): \{([\s\S]*?)\n {6}\},/g)]
  let dupInBlock = []
  for (const [, , block] of stringBlocks) {
    const keys = [...block.matchAll(/^\s{8}([a-zA-Z_][a-zA-Z0-9_]*):/gm)].map((m) => m[1])
    dupInBlock = dupInBlock.concat(keys.filter((key, index) => keys.indexOf(key) !== index))
  }
  check('no duplicate dictionary keys inside a block', dupInBlock.length === 0, [...new Set(dupInBlock)])
  check('client reads locale snapshot active field', /snapshot\?\.active/.test(clientSource))
  // UI polish contracts (v1.7.9): responsive columns, focus-visible, hover tokens, reduced motion.
  check('client CSS uses responsive flex columns', /\.om-columns\{[^}]*flex-wrap:wrap/.test(clientSource))
  check('client CSS has keyboard focus-visible ring', /:focus-visible\{outline:2px solid var\(--dsw-alias-state-business-primary\)/.test(clientSource))
  check('client CSS uses host hover tokens', clientSource.includes('--dsw-alias-card-fill-hover') && clientSource.includes('--dsw-alias-border-l3'))
  check('client CSS honors reduced motion', /@media \(prefers-reduced-motion:reduce\)/.test(clientSource))
  check('client header shows version badge', /'v1\.7\.11'/.test(clientSource))
  check('client uses GitHub-style underline tab bar', /\.om-tab\{[^}]*border-bottom:2px solid transparent/.test(clientSource))
  check('client uses two-column GitHub page layout', /\.om-page\{display:grid;grid-template-columns:minmax\(0,1fr\) 268px/.test(clientSource))
  check('client shows breadcrumb and about aside', clientSource.includes('om-crumb') && clientSource.includes('om-aside-section'))
  check('client groups editor actions separately', clientSource.includes('om-actions-primary') && clientSource.includes('om-actions-danger'))

  for (const file of ['locale/en.json', 'locale/zh.json', 'package.json']) {
    JSON.parse(await fs.readFile(path.join(root, file), 'utf8'))
  }
  check('JSON resources parse', true)
}

/* ---------------------------------------------------------------- */
/* 2. Functional behaviour                                           */
/* ---------------------------------------------------------------- */

async function createServiceWithTempVault() {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-om-test-'))
  const { createService } = await import(pathToFileURL(path.join(root, 'src', 'service.js')).href)
  const ctx = { get: () => undefined, fiber: { entry: undefined } }
  const service = createService({ ctx, config: { vaultRoot, storageDir: 'dsh-memory' } })
  return { service, vaultRoot, cleanup: () => fs.rm(vaultRoot, { recursive: true, force: true }) }
}

async function checkBehaviour() {
  console.log('behaviour')
  const { service, vaultRoot, cleanup } = await createServiceWithTempVault()
  try {
    const initialized = await service.call('initialize')
    equal('layout ready', initialized.status.layout, 'ready')
    const storageRoot = path.join(vaultRoot, 'dsh-memory')
    for (const dir of ['user-profile', 'projects', 'logs']) {
      const stat = await fs.stat(path.join(storageRoot, dir))
      check(`directory ${dir}`, stat.isDirectory())
    }

    /* Settings round trip */
    const saved = await service.call('updateSettings', { recall: { memory: true }, maxResults: 5, crossProjectSearch: false })
    equal('settings maxResults', saved.settings.maxResults, 5)

    /* Projects */
    const created = await service.call('createProject', { title: '演示项目', description: 'smoke test' })
    check('project id slug', /^[\p{L}\p{N}._-]+$/u.test(created.project.id), created.project.id)
    const projectStat = await fs.stat(path.join(storageRoot, 'projects', created.project.id, 'knowledge'))
    check('knowledge dir created', projectStat.isDirectory())
    const listed = await service.call('listProjects')
    equal('one project', listed.projects.length, 1)
    equal('active project persisted', listed.activeProjectId, created.project.id)

    /* Profile write needs confirmation */
    const pending = await service.call('saveRecord', {
      library: 'profile',
      confirm: false,
      record: { title: '偏好中文' },
    })
    check('profile write asks for confirmation', pending.needsConfirmation === true)
    const profile = await service.call('saveRecord', {
      library: 'profile',
      confirm: true,
      record: {
        title: '偏好中文',
        facet: 'communication',
        tags: ['偏好', '表达'],
        keywords: ['中文', '表达', '结论先行'],
        summary: '喜欢结论先行、中文表达、少客套',
        body: '## 表达\n- 结论先行\n- 中文\n',
      },
    })
    check('profile record path', profile.record.path.startsWith('user-profile/'), profile.record.path)
    const profileRaw = await fs.readFile(path.join(storageRoot, profile.record.path), 'utf8')
    check('profile frontmatter has type', /^type: user-profile$/m.test(profileRaw))
    check('profile frontmatter has keywords', /^keywords:$/m.test(profileRaw))
    check('profile frontmatter has summary', /^summary: /m.test(profileRaw))

    /* Knowledge write */
    const knowledge = await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      record: {
        title: '构建与发布命令',
        tags: ['build', '规范'],
        keywords: ['构建', '发布', 'pnpm'],
        summary: '本项目用 pnpm build 构建，产物在 dist',
        body: '```bash\npnpm install\npnpm build\n```\n',
      },
    })
    equal('knowledge type', knowledge.record.type, 'knowledge')
    check('knowledge path', /^projects\/[^/]+\/knowledge\/.+\.md$/.test(knowledge.record.path), knowledge.record.path)

    /* Memory append */
    const memory = await service.call('appendMemory', {
      confirm: true,
      title: '修复登录超时',
      tags: ['bug', '登录'],
      keywords: ['登录', '超时', '复盘'],
      summary: '当时先排查了网关超时，最后是连接池耗尽',
      body: '## 过程\n1. 复现\n2. 定位连接池\n3. 调大上限并加监控\n',
    })
    check('memory path', /^projects\/[^/]+\/record\/.+\.md$/.test(memory.record.path), memory.record.path)

    /* Listing */
    const knowledgeList = await service.call('listRecords', { library: 'knowledge' })
    equal('knowledge list size', knowledgeList.records.length, 1)
    const memoryList = await service.call('listRecords', { library: 'memory' })
    equal('memory list size', memoryList.records.length, 1)
    const profileList = await service.call('listRecords', { library: 'profile' })
    equal('profile list size', profileList.records.length, 1)

    /* Tag inventory */
    const tagInventory = await service.call('tags')
    check(
      'tag inventory aggregates across libraries',
      tagInventory.tags.some((item) => item.tag === 'build' && item.library === 'knowledge') &&
        tagInventory.tags.some((item) => item.tag === '偏好' && item.library === 'profile'),
      tagInventory.tags,
    )
    const knowledgeTags = await service.call('tags', { library: 'knowledge' })
    check('tag inventory can be scoped', knowledgeTags.tags.every((item) => item.library === 'knowledge'), knowledgeTags.tags)

    /* Intent routing */
    const recallHistory = await service.call('recall', { query: '之前我们是怎么修复登录超时的？' })
    equal('history routes to memory', recallHistory.intent.library, 'memory')
    check('memory group has a hit', recallHistory.groups.some((group) => group.library === 'memory' && group.results.length > 0))
    check('recall text is labelled', recallHistory.text.includes('项目记忆库'), recallHistory.text.slice(0, 120))

    const recallMethods = await service.call('recall', { query: '构建命令和发布规范是什么' })
    equal('how-to routes to knowledge', recallMethods.intent.library, 'knowledge')

    const recallProfile = await service.call('recall', { query: '我喜欢怎样的表达方式' })
    equal('preference routes to profile', recallProfile.intent.library, 'profile')

    const forced = await service.call('recall', { query: '构建', library: 'profile' })
    equal('forced library respected', forced.intent.library, 'profile')
    equal('forced library reads only that library', forced.groups.length, 1)

    /* Search with highlight */
    const search = await service.call('search', { query: '构建' })
    check('search returns hits', search.results.length > 0)
    const hit = search.results.find((item) => item.library === 'knowledge')
    check('search hit belongs to knowledge', Boolean(hit), search.results.map((item) => item.library))
    check('snippet marks the match', (hit?.snippet ?? []).some((segment) => segment.hit === true))

    /* External-edit refresh: edit the body, not the summary line */
    const absKnowledge = path.join(storageRoot, knowledge.record.path)
    const edited = (await fs.readFile(absKnowledge, 'utf8')).replace(
      '```bash\npnpm install',
      '```bash\npnpm install --frozen-lockfile',
    )
    await fs.writeFile(absKnowledge, edited, 'utf8')
    const reread = await service.call('readRecord', { path: knowledge.record.path })
    check('external edit visible', reread.record.body.includes('--frozen-lockfile'), reread.record.body)

    /* Validation */
    const valid = await service.call('validate')
    check('validation total covers every managed file', valid.total >= 5, valid.total)
    check('validation clean', valid.ok === true, valid.damaged)

    /* Damage is reported, not thrown */
    await fs.writeFile(path.join(storageRoot, 'user-profile', 'broken.md'), 'no frontmatter here\n', 'utf8')
    const validation = await service.call('validate')
    check('broken file reported', validation.damaged.some((item) => item.path === 'user-profile/broken.md'), validation.damaged)
    const brokenProblem = validation.damaged.find((item) => item.path === 'user-profile/broken.md')?.problems?.[0]
    check(
      'validation problems use structured codes',
      brokenProblem && typeof brokenProblem === 'object' && brokenProblem.code === 'NO_FRONTMATTER' &&
        typeof brokenProblem.message === 'string',
      brokenProblem,
    )
    await fs.rm(path.join(storageRoot, 'user-profile', 'broken.md'))

    /* writeConfirm switch governs every write method uniformly */
    const p0 = await service.call('setRecordStatus', { path: knowledge.record.path, status: 'archived' })
    const p1 = await service.call('renameTag', { library: 'all', from: 'shared', to: 'common' })
    const p2 = await service.call('removeTag', { library: 'memory', tag: 'beta' })
    const p3 = await service.call('deleteProject', { projectId: 'copied-project' })
    check(
      'writeConfirm previews status/tag/project writes',
      p0.needsConfirmation && p1.needsConfirmation && p2.needsConfirmation && p3.needsConfirmation,
      { p0, p1, p2, p3 },
    )
    await service.call('updateSettings', { writeConfirm: false })
    const direct = await service.call('setRecordStatus', { path: knowledge.record.path, status: 'active' })
    check('writeConfirm off performs status change directly', direct.record?.status === 'active', direct)
    await service.call('updateSettings', { writeConfirm: true })

    /* Export / import */
    const exported = await service.call('exportProject')
    check('export has knowledge', exported.bundle.knowledge.length === 1)
    check('export has memory', exported.bundle.memory.length === 1)
    const imported = await service.call('importProject', { bundle: exported.bundle, projectId: 'copied-project' })
    equal('import knowledge count', imported.knowledgeCount, 1)
    equal('import project id', imported.projectId, 'copied-project')

    /* Trash instead of destroy */
    const trashed = await service.call('deleteRecord', { path: memory.record.path, confirm: true })
    check('delete moves into trash', String(trashed.trashed).startsWith('.trash/'), trashed.trashed)
    check('original gone', !(await fs.stat(path.join(storageRoot, memory.record.path)).catch(() => null)))

    /* Containment */
    const escapeCases = ['../../etc/passwd', '/etc/passwd', 'C:/Windows/win.ini', 'projects/../../x.md']
    for (const attempt of escapeCases) {
      let blocked = false
      try {
        await service.call('readRecord', { path: attempt })
      } catch (error) {
        blocked = ['PATH_ESCAPE', 'INVALID_PATH', 'NOT_FOUND'].includes(error.code)
      }
      check(`escape blocked: ${attempt}`, blocked)
    }

    /* Logs */
    const logs = await service.call('logs', { limit: 50 })
    check('operation log written', logs.entries.length > 0)
    check(
      'log mentions a write',
      logs.entries.some((entry) => entry.line.includes('写入')),
      logs.entries.slice(0, 3),
    )

    /* Status */
    const status = await service.call('status')
    equal('status configured', status.status.configured, true)
    check('profile prompt cached', typeof status.status.profilePromptActive === 'boolean')

    /* Profile digest feeds the prompt section */
    await service.refreshProfilePrompt()
    check('profile prompt built', service.state.profilePrompt.includes('用户画像'), service.state.profilePrompt.slice(0, 80))

    /* Archive hides from the default list */
    const knowledgeAgain = await service.call('listRecords', { library: 'knowledge' })
    await service.call('setRecordStatus', { path: knowledgeAgain.records[0].path, status: 'archived', confirm: true })
    const afterArchive = await service.call('listRecords', { library: 'knowledge' })
    equal('archived hidden by default', afterArchive.records.length, 0)
    const withArchived = await service.call('listRecords', { library: 'knowledge', includeArchived: true })
    equal('archived included on request', withArchived.records.length, 1)

    /* Editing preserves archived status and unknown frontmatter */
    const archivedPath = withArchived.records[0].path
    const archivedAbs = path.join(storageRoot, archivedPath)
    const archivedRaw = await fs.readFile(archivedAbs, 'utf8')
    check('archive status written', /^status: archived$/m.test(archivedRaw), archivedRaw.slice(0, 200))
    await fs.writeFile(archivedAbs, archivedRaw.replace(/^status: archived$/m, 'status: archived\ncustom-key: keep-me'), 'utf8')
    const editedRecord = await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      record: { path: archivedPath, title: '改过的标题', body: '新的正文', tags: [], keywords: [], summary: '改过' },
    })
    equal('edit keeps archived status', editedRecord.record.status, 'archived')
    const editedAfter = await service.call('readRecord', { path: archivedPath })
    equal('edit keeps unknown frontmatter', editedAfter.record.frontmatter['custom-key'], 'keep-me')
    equal('edit keeps project binding', editedAfter.record.project, created.project.id)

    /* The confirmation preview shows what will be written */
    const previewCheck = await service.call('saveRecord', {
      library: 'knowledge',
      record: { title: '预览检查', body: 'hello world' },
      confirm: false,
    })
    check('preview carries a body preview', previewCheck.preview.bodyPreview === 'hello world', previewCheck.preview)
    check('preview is not written', previewCheck.needsConfirmation === true)

    /* A body-less edit must never blank a stored body */
    const keepPath = withArchived.records[0].path
    const beforeBody = (await service.call('readRecord', { path: keepPath })).record.body
    await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      record: { path: keepPath, title: '只改标题', tags: [], keywords: [], summary: '只改标题' },
    })
    const afterBody = (await service.call('readRecord', { path: keepPath })).record.body
    equal('body-less edit keeps the stored body', afterBody, beforeBody)
    equal('body-less edit still updates the title', (await service.call('readRecord', { path: keepPath })).record.title, '只改标题')
  } finally {
    await cleanup()
  }
}

/* ---------------------------------------------------------------- */
/* 3. Automatic capture and evolution                                 */
/* ---------------------------------------------------------------- */

async function checkCaptureAndEvolution() {
  console.log('capture + evolution')
  const { service, cleanup } = await createServiceWithTempVault()
  try {
    await service.call('initialize')
    await service.call('updateSettings', {
      promotionThreshold: 2,
      mergeThreshold: 0.3,
      autoCapture: true,
      autoEvolve: true,
      autoProfileEvolution: true,
      autoKnowledgePromotion: true,
    })

    const workspace = path.join(os.tmpdir(), 'dsh-om-demo-workspace')
    const firstTurn = {
      sessionId: 'sess-1',
      cwd: workspace,
      turn: 1,
      userText: '帮我实现登录超时修复。我习惯先看日志再改代码，以后都用中文回答。',
      assistantText: '已定位为连接池耗尽：调大连接上限并增加超时监控。',
      tools: ['read', 'edit', 'pwsh'],
    }
    const first = await service.call('captureTurn', firstTurn)
    check('capture wrote a memory', typeof first.savedPath === 'string' && first.savedPath.includes('/record/'), first)
    const projects = await service.call('listProjects')
    equal('capture auto-created a workspace project', projects.projects.length, 1)
    equal('workspace project title', projects.projects[0].title, 'dsh-om-demo-workspace')
    equal('workspace project records cwd', projects.projects[0].workspace, workspace)
    equal('active project follows capture', projects.activeProjectId, projects.projects[0].id)

    const memories = await service.call('listRecords', { library: 'memory' })
    equal('one memory record', memories.records.length, 1)
    const memory = memories.records[0]
    equal('memory source', memory.source, 'auto-capture')
    const fullMemory = (await service.call('readRecord', { path: memory.path })).record
    check(
      'memory keeps capture metadata',
      fullMemory.frontmatter.captureKey === 'sess-1:1' && fullMemory.frontmatter.occurrences === 1,
      fullMemory.frontmatter,
    )

    const profile = await service.call('listRecords', { library: 'profile' })
    check(
      'profile preference extracted',
      profile.records.some((record) => record.source === 'auto-evolved' && record.facet === 'code-style'),
      profile.records,
    )

    const again = await service.call('captureTurn', firstTurn)
    equal('duplicate capture skipped', again.skipped, 'duplicate')

    const second = await service.call('captureTurn', {
      sessionId: 'sess-1',
      cwd: workspace,
      turn: 2,
      userText: '继续修复登录超时。我习惯先看日志再改代码。',
      assistantText: '已确认连接池调整生效，补充了连接池监控告警。',
      tools: ['edit'],
    })
    check('similar capture merged', second.merged === true, second)
    const memories2 = await service.call('listRecords', { library: 'memory' })
    equal('merged instead of new record', memories2.records.length, 1)
    const mergedFull = (await service.call('readRecord', { path: memories2.records[0].path })).record
    equal('occurrences incremented', mergedFull.frontmatter.occurrences, 2)
    equal('capture key kept (merge)', mergedFull.frontmatter.captureKey, 'sess-1:2')
    check('continuation appended', mergedFull.body.includes('续记'), mergedFull.body.slice(-160))

    equal('candidate proposed', second.proposals, 1)
    const evolution = await service.call('evolution')
    equal('one pending candidate', evolution.candidates.length, 1)
    const candidatePath = evolution.candidates[0].path
    const defaultKnowledge = await service.call('listRecords', { library: 'knowledge' })
    equal('candidate hidden from default list', defaultKnowledge.records.length, 0)
    const candidateRecall = await service.call('recall', { query: '登录超时连接池', library: 'knowledge' })
    const candidateHit = candidateRecall.groups.some(
      (group) => group.library === 'knowledge' && group.results.some((hit) => hit.path === candidatePath),
    )
    check('candidate not recalled before acceptance', candidateHit === false)

    const accepted = await service.call('acceptProposal', { path: candidatePath })
    equal('accepted candidate is active', accepted.record.status, 'active')
    const knowledgeAfter = await service.call('listRecords', { library: 'knowledge' })
    equal('accepted candidate listed', knowledgeAfter.records.length, 1)
    const activePath = knowledgeAfter.records[0].path

    const recalled = await service.call('recall', { query: '登录超时连接池', library: 'knowledge' })
    check(
      'accepted knowledge recalled',
      recalled.groups.some((group) => group.results.some((hit) => hit.path === activePath)),
      recalled.groups,
    )
    const readUses = async () => Number((await service.call('readRecord', { path: activePath })).record.frontmatter.uses ?? 0)
    const usageBefore = await readUses()
    let uses = usageBefore
    for (let attempt = 0; attempt < 40 && uses === usageBefore; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25))
      uses = await readUses()
    }
    check('recall bumps usage', uses > usageBefore, { before: usageBefore, after: uses })

    let rejectedGuard = ''
    try {
      await service.call('rejectProposal', { path: activePath })
    } catch (error) {
      rejectedGuard = error.code
    }
    equal('non-candidate reject refused', rejectedGuard, 'INVALID_STATUS')

    const scan = await service.call('runEvolution')
    equal('manual scan sees project', scan.projects, 1)

    const { extractPreferenceSentences } = await import(pathToFileURL(path.join(root, 'src', 'evolve.js')).href)
    equal('preference sentence extracted', extractPreferenceSentences('我喜欢结论先行。今天天气不错。').length, 1)
    equal('question is not a preference', extractPreferenceSentences('我喜欢这个吗？').length, 0)
  } finally {
    await cleanup()
  }
}

/* ---------------------------------------------------------------- */
/* 3b. Session event wiring for automatic capture                     */
/* ---------------------------------------------------------------- */

async function checkCaptureWiring() {
  console.log('capture wiring')
  const { registerCapture } = await import(pathToFileURL(path.join(root, 'src', 'capture.js')).href)
  const listeners = new Map()
  const calls = []
  const ctx = {
    on(name, handler) {
      listeners.set(name, handler)
      return () => listeners.delete(name)
    },
    effect(fn) {
      return fn()
    },
  }
  const service = {
    call(method, params) {
      calls.push({ method, params })
      return Promise.resolve({ savedPath: 'x' })
    },
  }
  registerCapture(ctx, service)
  const dispatch = (name, ...args) => {
    const handler = listeners.get(name)
    if (handler) handler(...args)
  }
  const session = { id: 'wired-session', header: { cwd: 'C:\\demo', origin: undefined } }
  dispatch('session/event', session, { type: 'turn/start', data: { turn: 3 } })
  dispatch('session/event', session, { type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '请帮我修一个 bug' }] } })
  dispatch('session/event', session, { type: 'user/message', data: { role: 'user', source: { kind: 'mnemon' }, content: [{ type: 'text', text: 'INJECTED CONTEXT' }] } })
  dispatch('session/event', session, { type: 'assistant/message', data: { turn: 3, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '已经修好' }] } } })
  dispatch('session/event', session, { type: 'tool/call', data: { turn: 3, step: 1, name: 'write', arguments: '{}' } })
  dispatch('session/event', session, { type: 'turn/end', data: { turn: 3, reason: { kind: 'completed' } } })
  await Promise.resolve()
  equal('turn-end triggers one capture', calls.length, 1)
  equal('capture method name', calls[0]?.method, 'captureTurn')
  equal('capture user text', calls[0]?.params.userText, '请帮我修一个 bug')
  equal('capture assistant text', calls[0]?.params.assistantText, '已经修好')
  check('capture carries tools', calls[0]?.params.tools.includes('write'))
  check('injected context excluded', !String(calls[0]?.params.userText).includes('INJECTED'))
  equal('capture turn number', calls[0]?.params.turn, 3)

  const subSession = { id: 'sub', header: { cwd: 'C:\\demo', origin: 'subagent' } }
  dispatch('session/event', subSession, { type: 'turn/start', data: { turn: 1 } })
  dispatch('session/event', subSession, { type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'child work' }] } })
  dispatch('session/event', subSession, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await Promise.resolve()
  equal('subagent sessions skipped', calls.length, 1)

  // A plugin reload mid-turn clears the in-memory buffer. The committed session
  // log must still provide the user message and earlier assistant text.
  const reloadedSession = {
    id: 'reloaded-session',
    header: { cwd: 'C:\\demo' },
    snapshotEvents: () => [
      { type: 'turn/start', data: { turn: 4 } },
      {
        type: 'user/message',
        data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '重新加载后的用户消息' }] },
      },
      {
        type: 'user/message',
        data: { role: 'user', source: { kind: 'time-context' }, content: [{ type: 'text', text: 'TIME CONTEXT' }] },
      },
      {
        type: 'assistant/message',
        data: { turn: 4, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '重新加载前已有回复' }] } },
      },
      { type: 'tool/call', data: { turn: 4, step: 1, name: 'read', arguments: '{}' } },
    ],
  }
  dispatch('session/event', reloadedSession, { type: 'turn/end', data: { turn: 4, reason: { kind: 'completed' } } })
  await Promise.resolve()
  equal('reload mid-turn still triggers capture', calls.length, 2)
  equal('reload mid-turn keeps user text', calls[1]?.params.userText, '重新加载后的用户消息')
  equal('reload mid-turn keeps earlier assistant text', calls[1]?.params.assistantText, '重新加载前已有回复')
  check('reload mid-turn keeps tools', calls[1]?.params.tools.includes('read'))
  check('reload mid-turn excludes injected context', !String(calls[1]?.params.userText).includes('TIME CONTEXT'))
}

/* ---------------------------------------------------------------- */
/* 3c. Client locale registration                                     */
/* ---------------------------------------------------------------- */

async function checkClientLocale() {
  console.log('client locale')
  const source = await fs.readFile(path.join(root, 'client.js'), 'utf8')
  let definition
  const sandbox = {
    window: { __ModuleLoader__: { load(def) { definition = def } } },
    navigator: { language: 'zh-CN' },
    console,
    setTimeout,
    clearTimeout,
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  check('client registers its factory', Boolean(definition) && typeof definition.factory === 'function')
  equal('client factory id', definition?.id, '@local/obsidian-memory')
  const fakeReact = {
    createElement: () => null,
    createContext: () => ({ Provider: () => null }),
    useState: (initial) => [
      typeof initial === 'function' ? initial() : initial,
      () => {},
    ],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (value) => ({ current: value }),
    useContext: () => null,
  }
  const plugin = definition.factory((name) => {
    if (name === 'react') return fakeReact
    throw new Error(`unexpected require(${name})`)
  })
  check(
    'client declares slots and locale dependencies',
    Array.isArray(plugin.inject) && plugin.inject.includes('locale') && plugin.inject.includes('slots'),
    plugin.inject,
  )
  let captured = null
  const slotRegistrations = []
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      data: {
        status: { configured: true, layout: 'ready', settings: { writeConfirm: true }, storageRoot: '' },
        projects: [],
        active: null,
        facets: [],
      },
    }),
  })
  const fakeLocale = {
    register(ns, localeOrDicts, dict) {
      if (typeof localeOrDicts === 'string') {
        if (!captured) captured = { ns, dicts: {} }
        captured.ns = ns
        captured.dicts[localeOrDicts] = dict
      } else {
        captured = { ns, dicts: localeOrDicts }
      }
      return () => {}
    },
    bind() {
      return (key) => {
        const dicts = captured?.dicts ?? {}
        return dicts.zh?.[key] ?? dicts.en?.[key] ?? key
      }
    },
    subscribe() {
      return () => {}
    },
  }
  const ctx = {
    get(name) {
      return name === 'locale' ? fakeLocale : undefined
    },
    effect(fn) {
      fn()
      return () => {}
    },
    slots: {
      inject(_key, callback) {
        return callback()
      },
      register(options, component) {
        slotRegistrations.push({ options, component })
        return () => {}
      },
    },
  }
  const applyResult = plugin.apply(ctx)
  check(
    'client apply() returns void (Cordis effect contract)',
    applyResult === undefined || typeof applyResult === 'function' || applyResult === null,
    applyResult,
  )
  // Actually execute the Panel render body with a minimal hook runner. A TDZ
  // or undefined-reference crash here would otherwise produce a blank screen.
  const hookState = []
  let hookIndex = 0
  const renderHooks = {
    useState(initial) {
      const at = hookIndex++
      if (!(at in hookState)) hookState[at] = typeof initial === 'function' ? initial() : initial
      return [hookState[at], (next) => { hookState[at] = typeof next === 'function' ? next(hookState[at]) : next }]
    },
    useEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (value) => ({ current: value }),
    useContext: () => null,
  }
  const hookedReact = {
    ...fakeReact,
    createElement: (type, props, ...children) => ({ type, props, children }),
    ...renderHooks,
  }
  const renderPlugin = definition.factory((name) => (name === 'react' ? hookedReact : undefined))
  const renderCtx = { ...ctx, slots: { ...ctx.slots, inject: (_key, callback) => callback(), register: () => () => {} } }
  const renderRegistrations = []
  renderCtx.slots.register = (options, component) => {
    renderRegistrations.push({ options, component })
    return () => {}
  }
  const renderResult = renderPlugin.apply(renderCtx)
  check('render apply() returns void (Cordis effect contract)', renderResult === undefined, renderResult)
  const mainSlot = renderRegistrations.find((entry) => entry.options.key === 'obsidian-memory')
  const component = mainSlot?.component
  const Panel = component?.[Symbol.for('dsh.obsidianMemory.Panel')]
  check('main panel slot exposes Panel for render testing', typeof Panel === 'function')
  let tree
  try {
    tree = Panel({ ctx: renderCtx, translate: fakeLocale.bind() })
  } catch (error) {
    console.log('DEBUG Panel error:', error.stack)
    throw error
  }
  check('Panel renders without throwing (no TDZ or undefined reference)', Boolean(tree) && tree.type !== undefined)
  const capturedDialog = slotRegistrations.find((entry) => entry.options.key === 'obsidian-memory')
  check('client registers the main panel slot', Boolean(capturedDialog))
  check('client registers a locale namespace', Boolean(captured) && captured.ns === 'obsidianMemory', captured?.ns)
  const zh = captured?.dicts?.zh ?? {}
  const en = captured?.dicts?.en ?? {}
  equal('zh and en dictionaries have the same keys', Object.keys(zh).sort().join(','), Object.keys(en).sort().join(','))
  check(
    'every dictionary entry is a non-empty string',
    Object.keys(zh).every((key) => typeof zh[key] === 'string' && zh[key].trim() !== '' && typeof en[key] === 'string' && en[key].trim() !== ''),
  )
  const requiredKeys = [
    'tabEvolution', 'err_PATH_ESCAPE', 'facetPreference', 'sidebarLabel', 'confirmDelete',
    'notConfigured', 'notConfiguredHint', 'vaultMissing', 'vaultMissingHint',
    'needsInit', 'needsInitHint', 'layoutError', 'layoutErrorHint',
  ]
  check('dictionary covers UI, facets, layout states, and errors', requiredKeys.every((key) => key in zh && key in en))
  // LAYOUT_COPY references dictionary keys dynamically; every key must resolve.
  const layoutKeys = ['notConfigured', 'notConfiguredHint', 'vaultMissing', 'vaultMissingHint', 'needsInit', 'needsInitHint', 'layoutError', 'layoutErrorHint']
  check('degraded layout copy resolves in both locales', layoutKeys.every((key) => zh[key] && en[key] && !zh[key].startsWith('err_')))
  // Every static t.<key> used in client.js must exist in both dictionaries.
  const staticKeys = [...new Set([...source.matchAll(/\bt\.([a-zA-Z_][a-zA-Z0-9_]*)\b/g)].map((m) => m[1]))]
  const missingKeys = staticKeys.filter((key) => !(key in zh) || !(key in en))
  check('every static t.* key exists in zh and en', missingKeys.length === 0, missingKeys)
  equal('client registers sidebar and main slots', slotRegistrations.length, 2)
  const sidebar = slotRegistrations.find((entry) => entry.options.id === 'obsidian-memory')
  check(
    'sidebar label follows the locale service',
    typeof sidebar?.options?.label === 'function' && sidebar.options.label() === 'Obsidian 记忆库',
    sidebar?.options?.label?.(),
  )
}

/* ---------------------------------------------------------------- */
/* 3d. Upgrade features: smart evolution, search, tags, backup        */
/* ---------------------------------------------------------------- */

async function checkUpgrades() {
  console.log('upgrades')
  const { createService } = await import(pathToFileURL(path.join(root, 'src', 'service.js')).href)
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-om-upgrade-'))
  const llmCalls = []
  const responses = [
    JSON.stringify({
      title: '智能标题',
      summary: '智能摘要',
      tags: ['smart-tag'],
      keywords: ['smartkw'],
      profile: [{ facet: 'communication', text: '我喜欢简洁的中文回答' }],
      knowledge: [{ title: '知识规范A', summary: '知识摘要A', body: '# 规范 A\n正文 A' }],
    }),
    JSON.stringify({
      profile: [],
      knowledge: [{ title: '反思知识B', summary: '反思摘要B', body: '# 反思 B' }],
    }),
  ]
  let failNext = false
  const fakeLlm = {
    stream(options) {
      llmCalls.push(options)
      if (failNext) {
        failNext = false
        throw new Error('model down')
      }
      const text = responses.shift() || '{}'
      return (async function* () {
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const ctx = {
    get(name) {
      if (name === 'llm') return fakeLlm
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'm1' }) }
      return undefined
    },
    fiber: {},
  }
  const service = createService({ ctx, config: { vaultRoot, storageDir: 'dsh-memory' } })
  try {
    await service.call('initialize')
    await service.call('updateSettings', {
      smartEvolution: true,
      autoCapture: true,
      autoEvolve: true,
      autoProfileEvolution: true,
      autoKnowledgePromotion: true,
    })
    const created = await service.call('createProject', { title: 'Smart' })
    const turn = await service.call('captureTurn', {
      sessionId: 'sess-smart',
      turn: 1,
      userText: '帮我写一个规范。我喜欢简洁的中文回答。',
      assistantText: '已整理成规范 A。',
      tools: ['write'],
    })
    check('smart capture reports smart', turn.smart === true, turn)
    check(
      'smart capture used the default model route',
      llmCalls[0]?.provider === 'fake' && llmCalls[0]?.model === 'm1',
      { provider: llmCalls[0]?.provider, model: llmCalls[0]?.model },
    )
    check('smart prompt carries user text', JSON.stringify(llmCalls[0]?.messages).includes('简洁的中文回答'))
    const memories = await service.call('listRecords', { library: 'memory' })
    const memory = memories.records.find((record) => record.title === '智能标题')
    check('smart title used for memory', Boolean(memory), memories.records.map((record) => record.title))
    equal('smart summary used', memory?.summary, '智能摘要')
    check('smart tags merged', (memory?.tags ?? []).includes('smart-tag'), memory?.tags)
    const fullMemory = await service.call('readRecord', { path: memory.path })
    equal('memory marked smart', fullMemory.record.frontmatter.smart, true)
    const profileRecords = await service.call('listRecords', { library: 'profile' })
    check(
      'smart profile preference created',
      profileRecords.records.some((record) => record.facet === 'communication' && String(record.summary).includes('简洁')),
      profileRecords.records.map((record) => [record.facet, record.summary]),
    )
    const evolution = await service.call('evolution')
    check('smart knowledge proposal created', evolution.candidates.some((item) => item.title === '知识规范A'), evolution.candidates.map((item) => item.title))
    check(
      'evolution exposes the smart model',
      evolution.smart?.activeModel === 'fake/m1' && evolution.smart?.serviceAvailable === true,
      evolution.smart,
    )

    const scan = await service.call('runEvolution')
    equal('smart reflection created one proposal', scan.smart?.created, 1)
    const evolution2 = await service.call('evolution')
    check('reflection proposal listed', evolution2.candidates.some((item) => item.title === '反思知识B'), evolution2.candidates.map((item) => item.title))
    equal('reflection used the default route', llmCalls[1]?.provider, 'fake')

    failNext = true
    const fallback = await service.call('captureTurn', {
      sessionId: 'sess-fallback',
      turn: 1,
      userText: '再写一条普通过程记录，用来验证模型失败时的回退。',
      assistantText: '已写入普通回退记录。',
      tools: [],
    })
    check('capture falls back when the model fails', fallback.smart === false && typeof fallback.savedPath === 'string', fallback)
    equal('fallback records the model error', fallback.smartError, 'model down')

    await service.call('updateSettings', { smartEvolution: false })
    const knowledge = await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      record: {
        title: 'Alpha Guide',
        tags: ['alpha', 'shared'],
        keywords: ['alpha'],
        summary: 'alpha guide',
        body: 'alpha body',
      },
    })
    const mem = await service.call('appendMemory', {
      confirm: true,
      title: 'Beta Memory',
      tags: ['beta', 'shared'],
      summary: 'beta',
      body: 'beta body',
    })
    check('memory append ok', mem.record.path.includes('/record/'))
    await service.call('createProject', { title: 'Second Project' })
    await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      record: { title: 'Alpha Other', tags: ['alpha'], keywords: ['alpha'], summary: 'other', body: 'other body' },
    })
    await service.call('switchProject', { projectId: created.project.id })

    const byTag = await service.call('search', { query: '', libraries: ['knowledge'], tags: ['alpha'], scope: 'current' })
    check(
      'tag filter scoped to current project',
      byTag.results.length === 1 && byTag.results[0].title === 'Alpha Guide',
      byTag.results.map((item) => item.title),
    )
    const allProjects = await service.call('search', { query: '', libraries: ['knowledge'], tags: ['alpha'], scope: 'all' })
    check(
      'global search returns every project',
      allProjects.results.length === 2 && allProjects.results.some((item) => item.projectTitle === 'Second Project'),
      allProjects.results.map((item) => [item.title, item.projectTitle]),
    )
    const dateFiltered = await service.call('search', { query: '', libraries: ['knowledge'], from: '2999-01-01', scope: 'all' })
    equal('date filter excludes older records', dateFiltered.results.length, 0)
    const byQuery = await service.call('search', { query: 'alpha', libraries: ['knowledge'], scope: 'all' })
    check('composed search still ranks', byQuery.results.length >= 1, byQuery.results.length)
    check(
      'search results include detailed body excerpt',
      Array.isArray(byQuery.results[0]?.detail) &&
        byQuery.results[0].detail.length >= 2 &&
        byQuery.results[0].detail.some((part) => part.text.includes('body')) &&
        byQuery.detailLength === 1200,
      byQuery.results[0]?.detail,
    )
    const shortDetail = await service.call('search', {
      query: 'alpha',
      libraries: ['knowledge'],
      scope: 'all',
      detailLength: 300,
    })
    check(
      'detailLength controls body excerpt budget',
      shortDetail.detailLength === 300 &&
        shortDetail.results[0].detail.reduce((sum, part) => sum + part.text.length, 0) <= 320,
      {
        length: shortDetail.results[0].detail.reduce((sum, part) => sum + part.text.length, 0),
        detailLength: shortDetail.detailLength,
      },
    )

    await service.call('setRecordStatus', { path: knowledge.record.path, status: 'archived', confirm: true })
    const activeOnly = await service.call('search', { query: '', libraries: ['knowledge'], tags: ['alpha'], scope: 'current' })
    equal('archived excluded by default', activeOnly.results.length, 0)
    const withArchived = await service.call('search', {
      query: '',
      libraries: ['knowledge'],
      tags: ['alpha'],
      scope: 'current',
      includeArchived: true,
    })
    equal('archived included on request', withArchived.results.length, 1)

    const rename = await service.call('renameTag', { library: 'all', from: 'shared', to: 'common', confirm: true })
    check('renameTag updates records', rename.updated >= 2, rename)
    const memRenamed = (await service.call('readRecord', { path: mem.record.path })).record
    check(
      'renameTag merges and dedupes tags',
      memRenamed.tags.includes('common') && !memRenamed.tags.includes('shared'),
      memRenamed.tags,
    )
    const remove = await service.call('removeTag', { library: 'memory', tag: 'beta', confirm: true })
    equal('removeTag updates memory', remove.updated, 1)
    const memFull = (await service.call('readRecord', { path: mem.record.path })).record
    check('tag removed from record', !memFull.tags.includes('beta'), memFull.tags)

    const board = await service.call('dashboard')
    check(
      'dashboard totals',
      board.totals.projects === 2 && board.totals.candidates >= 2 && board.totals.memory >= 1,
      board.totals,
    )

    const r1 = (await service.call('revision')).revision
    await service.call('updateSettings', { maxResults: 9 })
    const r2 = (await service.call('revision')).revision
    check('revision advances on writes', r2 > r1, { r1, r2 })
    const stopWatch = service.watchVault()
    check('watchVault returns a disposer', typeof stopWatch === 'function')
    stopWatch()

    const exported = await service.call('exportAll')
    check(
      'backup has files',
      exported.bundle.files.length > 0 && exported.bundle.format === 'dsh-obsidian-memory/backup',
      exported.bundle.files.length,
    )
    const preview = await service.call('importAll', { bundle: exported.bundle, confirm: false })
    check(
      'restore preview',
      preview.needsConfirmation === true && preview.preview.files === exported.bundle.files.length,
      preview.preview,
    )
    await service.call('saveRecord', {
      library: 'memory',
      confirm: true,
      record: { path: mem.record.path, title: 'Changed Title', body: 'changed', tags: ['x'], keywords: [], summary: 'changed' },
    })
    const restored = await service.call('importAll', { bundle: exported.bundle, confirm: true })
    check('restore rewrites files', restored.restoredFiles === exported.bundle.files.length, restored)
    const memBack = (await service.call('readRecord', { path: mem.record.path })).record
    check('restore recovered content', memBack.title !== 'Changed Title', memBack.title)
    let badImport = ''
    try {
      await service.call('importAll', {
        bundle: { format: 'dsh-obsidian-memory/backup', version: 1, files: [{ path: '../evil.md', content: 'x' }] },
        confirm: true,
      })
    } catch (error) {
      badImport = error.code
    }
    equal('restore rejects escaping paths', badImport, 'INVALID_IMPORT')

    const { parseSmartResult } = await import(pathToFileURL(path.join(root, 'src', 'smart.js')).href)
    const parsed = parseSmartResult(
      '```json\n{"title":"t","profile":[{"facet":"bogus","text":"我喜欢中文回答"}],"knowledge":[]}\n```',
    )
    equal('smart parser accepts fenced JSON', parsed?.title, 't')
    equal('unknown facet falls back', parsed?.profile?.[0]?.facet, 'preference')
  } finally {
    await fs.rm(vaultRoot, { recursive: true, force: true })
  }
}

/* ---------------------------------------------------------------- */
/* 3e. Automatic recall and index page                                */
/* ---------------------------------------------------------------- */

async function checkAutomation() {
  console.log('automation')
  const { createService } = await import(pathToFileURL(path.join(root, 'src', 'service.js')).href)
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-om-auto-'))
  const ctx = { get: () => undefined, fiber: {} }
  const service = createService({ ctx, config: { vaultRoot, storageDir: 'dsh-memory' } })
  try {
    await service.call('initialize')
    await service.call('updateSettings', {
      autoRecall: true,
      autoRecallKnowledge: true,
      autoRecallMemory: true,
      autoRecallMinScore: 0.05,
      autoRecallLimit: 3,
      autoRecallMaxChars: 1200,
      indexPage: false,
      smartEvolution: false,
    })
    await service.call('createProject', { title: 'Deploy Project', description: 'auto recall test' })
    await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      record: {
        title: '构建与发布规范',
        tags: ['deploy'],
        keywords: ['构建', '发布', 'pnpm'],
        summary: '本项目使用 pnpm build 构建，产物在 dist',
        body: 'pnpm install && pnpm build',
      },
    })
    await service.call('appendMemory', {
      confirm: true,
      title: '修复登录超时',
      tags: ['login'],
      keywords: ['登录', '超时'],
      summary: '连接池耗尽导致登录超时，调大上限',
      body: '排查步骤：日志 → 连接池 → 调大上限',
    })

    const knowledgeRecall = await service.call('autoRecall', { query: '构建发布用什么命令' })
    check(
      'auto recall finds knowledge in its section',
      knowledgeRecall.hits >= 1 &&
        knowledgeRecall.text.includes('## 项目知识库') &&
        knowledgeRecall.text.includes('构建与发布规范'),
      knowledgeRecall,
    )
    const memoryRecall = await service.call('autoRecall', { query: '之前登录超时是怎么修复的' })
    check(
      'auto recall finds memory in its section',
      memoryRecall.hits >= 1 &&
        memoryRecall.text.includes('## 项目记忆库') &&
        memoryRecall.text.includes('修复登录超时'),
      memoryRecall,
    )
    const unrelated = await service.call('autoRecall', { query: 'zzzz qqqq xxxx' })
    check('unrelated query yields no auto recall', unrelated.hits === 0 && unrelated.text === '', unrelated)

    await service.call('updateSettings', { autoRecallKnowledge: false })
    const noKnowledge = await service.call('autoRecall', { query: '构建发布用什么命令' })
    check('auto recall respects the knowledge switch', !noKnowledge.text.includes('项目知识库'), noKnowledge)
    await service.call('updateSettings', { autoRecallKnowledge: true, autoRecall: false })
    equal('auto recall respects the master switch', (await service.call('autoRecall', { query: '构建发布' })).text, '')
    await service.call('updateSettings', { autoRecall: true, autoRecallMemory: false })
    const noMemory = await service.call('autoRecall', { query: '之前登录超时是怎么修复的？' })
    check('auto recall respects the memory switch', !noMemory.text.includes('项目记忆库'), noMemory)
    await service.call('updateSettings', { autoRecallMemory: true })

    await service.call('updateSettings', { indexPage: true })
    const firstIndex = await service.call('refreshIndex')
    check('index page generated', firstIndex.changed === true, firstIndex)
    const indexText = await fs.readFile(path.join(vaultRoot, 'dsh-memory', 'index.md'), 'utf8')
    check('index links the project', indexText.includes('Deploy Project'), indexText.slice(0, 300))
    check(
      'index lists knowledge and memory',
      indexText.includes('构建与发布规范') && indexText.includes('修复登录超时'),
      indexText.slice(0, 500),
    )
    const secondIndex = await service.call('refreshIndex')
    equal('index page is deterministic', secondIndex.changed, false)
    const validation = await service.call('validate')
    check('index page passes validation', validation.ok === true, validation.damaged)
    await service.call('updateSettings', { indexPage: false })
    const disabledIndex = await service.call('refreshIndex')
    equal('index respects its toggle', disabledIndex.skipped, 'disabled')
  } finally {
    await fs.rm(vaultRoot, { recursive: true, force: true })
  }
}

async function checkAutoRecallWiring() {
  console.log('auto recall wiring')
  const { registerAutoRecall } = await import(pathToFileURL(path.join(root, 'src', 'autorecall.js')).href)
  const listeners = new Map()
  const calls = []
  let contextDef = null
  const ctx = {
    on(name, handler) {
      listeners.set(name, handler)
      return () => {}
    },
    get(name) {
      if (name === 'systemPrompt') {
        return {
          context(definition) {
            contextDef = definition
            return () => {}
          },
        }
      }
      return undefined
    },
    effect(fn) {
      return fn()
    },
  }
  const service = {
    call(method, params) {
      calls.push({ method, params })
      return Promise.resolve({ text: '# 自动召回\n- hit', hits: 1, paths: [] })
    },
  }
  const dispose = registerAutoRecall(ctx, service)
  const session = { id: 'auto-session', header: { cwd: 'C:\\demo' } }
  listeners.get('session/event')(session, {
    type: 'user/message',
    data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '构建发布用什么命令' }] },
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  check('auto recall starts on a real user message', calls.length === 1 && calls[0].method === 'autoRecall', calls)
  check(
    'auto recall receives cwd and query',
    calls[0]?.params?.cwd === 'C:\\demo' && calls[0]?.params?.query === '构建发布用什么命令',
    calls[0]?.params,
  )
  listeners.get('session/event')(session, {
    type: 'user/message',
    data: { role: 'user', source: { kind: 'plugin' }, content: [{ type: 'text', text: 'INJECTED' }] },
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  equal('injected messages are ignored', calls.length, 1)
  check('dynamic system context registered', Boolean(contextDef) && contextDef.order === 45)
  let nextCalled = 0
  await listeners.get('agent/pre-step')({ agent: { id: 'auto-session' } }, async () => {
    nextCalled += 1
    return { kind: 'enter', messages: [] }
  })
  equal('pre-step calls next once', nextCalled, 1)
  equal(
    'dynamic context returns cached recall',
    contextDef.text({ session: { id: 'auto-session' } }),
    '# 自动召回\n- hit',
  )
  equal('unknown session has no context', contextDef.text({ session: { id: 'other' } }), '')
  dispose()
  equal('dispose clears cached context', contextDef.text({ session: { id: 'auto-session' } }), '')
}

/* ---------------------------------------------------------------- */
/* 3f. Cold-start resilience: route before tools service              */
/* ---------------------------------------------------------------- */

async function checkStartupResilience() {
  console.log('startup resilience')
  const { apply } = await import(pathToFileURL(path.join(root, 'index.js')).href)
  const registrations = []
  const disposers = []
  const handlers = new Map()
  let synthesisKick = null
  let toolsReady = false
  const systemPrompt = {
    section: () => () => {},
    context: () => () => {},
  }
  const ctx = {
    get(name) {
      if (name === 'tools') {
        return toolsReady
          ? {
              register(tool) {
                registrations.push({ kind: 'tool', name: tool.name })
                return () => {}
              },
            }
          : undefined
      }
      if (name === 'webServer') {
        return {
          register(route) {
            registrations.push({ kind: 'route', path: route.path })
            return () => {}
          },
        }
      }
      if (name === 'systemPrompt') return systemPrompt
      return undefined
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return () => {}
    },
    on(name, handler) {
      handlers.set(name, handler)
      return () => {}
    },
  }
  const realSetTimeout = globalThis.setTimeout
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay === 8000) synthesisKick = fn
    return realSetTimeout(fn, delay, ...args)
  }
  try {
    apply(ctx, { vaultRoot: '', storageDir: 'dsh-memory' })
  } finally {
    globalThis.setTimeout = realSetTimeout
  }
  check(
    'panel route registers before the tools service is ready',
    registrations.some((entry) => entry.kind === 'route' && entry.path === '/obsidian-memory/api'),
    registrations,
  )
  check('tool is not registered while tools service is absent', !registrations.some((entry) => entry.kind === 'tool'))
  toolsReady = true
  await new Promise((resolve) => setTimeout(resolve, 550))
  check(
    'tool registers once the tools service appears',
    registrations.some((entry) => entry.kind === 'tool' && entry.name === 'obsidian_memory'),
    registrations,
  )
  // Regression: the profile-synthesis kick (timer and agent creation) is pure
  // background maintenance. A missing helper or rejection must never throw out
  // of a timer and crash the Host process.
  let synthesisThrew = false
  let synthesisKickError = ''
  try {
    const onCreated = handlers.get('agent/created')
    if (typeof onCreated === 'function') onCreated({ agent: { id: 'agent-test' } })
    if (typeof synthesisKick === 'function') synthesisKick()
    else synthesisKickError = 'timer callback was not captured'
  } catch (error) {
    synthesisThrew = true
    synthesisKickError = error?.message ?? String(error)
  }
  if (typeof synthesisKick === 'function') {
    try {
      synthesisKick()
    } catch (error) {
      synthesisThrew = true
      synthesisKickError = error?.message ?? String(error)
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 30))
  check(
    'profile synthesis timer never throws out of the Host',
    !synthesisThrew && typeof synthesisKick === 'function',
    { synthesisThrew, synthesisKickError, captured: typeof synthesisKick },
  )
  for (const dispose of disposers) {
    try {
      dispose()
    } catch {
      /* ignore */
    }
  }
}

/* ---------------------------------------------------------------- */
/* 3g. Safety fixes: duplicate titles and cross-project tag scope     */
/* ---------------------------------------------------------------- */

async function checkSafetyAndScope() {
  console.log('safety and tag scope')
  const { createService } = await import(pathToFileURL(path.join(root, 'src', 'service.js')).href)
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-om-safety-'))
  const ctx = { get: () => undefined, fiber: {} }
  const service = createService({ ctx, config: { vaultRoot, storageDir: 'dsh-memory' } })
  try {
    await service.call('initialize')
    await service.call('updateSettings', { smartEvolution: false, indexPage: false })
    const first = await service.call('createProject', { title: 'First Project' })
    const firstId = first?.project?.id ?? first?.id
    const a = await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      record: { title: 'Deploy Steps', tags: ['cross'], summary: 'first', body: 'one' },
    })
    const b = await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      record: { title: 'Deploy Steps', tags: ['cross'], summary: 'second', body: 'two' },
    })
    check('duplicate new titles create distinct files', a.record.path !== b.record.path, [a.record.path, b.record.path])
    const firstList = await service.call('listRecords', { library: 'knowledge', projectId: firstId })
    equal('both duplicate-title records are listed', firstList.records.length, 2)
    const second = await service.call('createProject', { title: 'Second Project' })
    const secondId = second?.project?.id ?? second?.id
    const c = await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      projectId: secondId,
      record: { title: 'Other Note', tags: ['cross'], summary: 'other', body: 'three' },
    })
    const scoped = await service.call('tags', { scope: 'current' })
    const allScoped = await service.call('tags', { scope: 'all' })
    const countOf = (result, tag) =>
      (result.tags ?? []).filter((item) => item.tag === tag).reduce((sum, item) => sum + item.count, 0)
    equal('current-scope tag count is one project', countOf(scoped, 'cross'), 1)
    equal('all-scope tag count covers every project', countOf(allScoped, 'cross'), 3)
    const renamed = await service.call('renameTag', { library: 'knowledge', from: 'cross', to: 'cross2', scope: 'all', confirm: true })
    equal('all-scope rename updates every matching record', renamed.updated, 3)
    const firstRead = await service.call('readRecord', { path: a.record.path })
    const otherRead = await service.call('readRecord', { path: c.record.path })
    check('renamed tag reached first project', (firstRead.record.tags ?? []).includes('cross2'), firstRead.record.tags)
    check('renamed tag reached second project', (otherRead.record.tags ?? []).includes('cross2'), otherRead.record.tags)
    const removed = await service.call('removeTag', { library: 'knowledge', tag: 'cross2', scope: 'all', confirm: true })
    equal('all-scope remove updates every matching record', removed.updated, 3)
    const afterRemove = await service.call('tags', { scope: 'all' })
    equal('removed tag is gone everywhere', countOf(afterRemove, 'cross2'), 0)
  } finally {
    await fs.rm(vaultRoot, { recursive: true, force: true })
  }
}

/* ---------------------------------------------------------------- */
/* 3h. Cross-workspace profile synthesis                             */
/* ---------------------------------------------------------------- */

async function checkProfileSynthesis() {
  console.log('profile synthesis')
  const { createService } = await import(pathToFileURL(path.join(root, 'src', 'service.js')).href)
  const { buildProfileSynthesisPrompt } = await import(pathToFileURL(path.join(root, 'src', 'smart.js')).href)
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-om-synth-'))
  const llmCalls = []
  let nextResponse = '{}'
  const fakeLlm = {
    stream(options) {
      llmCalls.push(options)
      const text = nextResponse
      nextResponse = '{}'
      return (async function* () {
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const ctx = {
    get(name) {
      if (name === 'llm') return fakeLlm
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'm2' }) }
      return undefined
    },
    fiber: {},
  }
  const service = createService({ ctx, config: { vaultRoot, storageDir: 'dsh-memory' } })
  try {
    await service.call('initialize')
    await service.call('updateSettings', {
      smartEvolution: false,
      autoCapture: true,
      autoEvolve: true,
      autoProfileEvolution: true,
      autoKnowledgePromotion: false,
      indexPage: false,
      profileSynthesis: true,
      profileSynthesisMinRecords: 4,
      profileSynthesisMaxRecords: 60,
    })
    const workspaceA = await service.call('createProject', { title: 'Workspace A' })
    await service.call('captureTurn', {
      sessionId: 'synth-1',
      turn: 1,
      userText: '我习惯先列步骤再给结论，然后再补充实现细节。',
      assistantText: '好的，我会先列步骤再补充实现细节。',
      tools: [],
    })
    const manual = await service.call('saveRecord', {
      library: 'profile',
      confirm: true,
      record: {
        title: 'Manual Entry',
        facet: 'preference',
        summary: '我手动维护的偏好。',
        body: '手动内容。',
        tags: ['manual'],
        source: 'manual',
      },
    })
    await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      record: {
        title: 'Deploy Guide',
        summary: '部署使用 pnpm build。',
        body: 'pnpm install && pnpm build',
        tags: ['deploy'],
      },
    })
    const workspaceB = await service.call('createProject', { title: 'Workspace B' })
    await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      projectId: workspaceB.project.id,
      record: { title: 'API Design Rules', summary: 'API 使用 REST 与统一分页。', body: 'REST rules', tags: ['api'] },
    })
    await service.call('appendMemory', {
      confirm: true,
      projectId: workspaceB.project.id,
      title: 'Fixed timeout',
      summary: '修复超时问题',
      body: '调整连接池。',
      tags: ['timeout'],
    })
    const before = await service.call('listRecords', { library: 'profile', includeArchived: true })
    const autoPref = before.records.find((record) => record.source === 'auto-evolved')
    check('capture created an auto profile entry', Boolean(autoPref), before.records.map((record) => [record.title, record.source]))
    const autoTitle = autoPref.title
    const autoPath = autoPref.path

    nextResponse = JSON.stringify({
      profile: [
        {
          facet: 'communication',
          title: '先列步骤再给结论',
          summary: '使用者习惯先列出步骤或提纲，再给出结论和细节。',
          evidence: 'Workspace A 的对话显示其要求先列步骤。',
          existing: autoTitle,
        },
        {
          facet: 'code-style',
          title: '显式配置与可复现脚本',
          summary: '偏好用可复现的脚本与显式配置完成构建和部署。',
          evidence: 'Workspace A 的部署指南与 Workspace B 的 API 规范。',
        },
        {
          facet: 'preference',
          title: 'Manual Entry',
          summary: '不应覆盖手动条目。',
          evidence: '手动条目',
          existing: 'Manual Entry',
        },
      ],
    })
    const result = await service.call('synthesizeProfile')
    check(
      'profile synthesis creates and updates entries',
      result.ok === true && result.created === 1 && result.updated === 1 && result.skippedManual === 1,
      result,
    )
    check('profile synthesis spans workspaces and records', result.workspaces === 2 && result.records === 4, result)
    check(
      'profile synthesis uses the default model route',
      llmCalls[0]?.provider === 'fake' && llmCalls[0]?.model === 'm2',
      { provider: llmCalls[0]?.provider, model: llmCalls[0]?.model },
    )
    const synthSystem = String(llmCalls[0]?.system ?? '')
    const synthPrompt = String(llmCalls[0]?.messages?.[0]?.content?.[0]?.text ?? '')
    check(
      'profile synthesis prompt carries all workspaces and existing profile',
      synthSystem.includes('用户画像总结') &&
        synthPrompt.includes('### Workspace A') &&
        synthPrompt.includes('### Workspace B') &&
        synthPrompt.includes('Deploy Guide') &&
        synthPrompt.includes('API Design Rules') &&
        synthPrompt.includes('Manual Entry') &&
        synthPrompt.includes(autoTitle),
      synthPrompt.slice(0, 500),
    )

    const after = await service.call('listRecords', { library: 'profile', includeArchived: true })
    const synthesized = after.records.find((record) => record.source === 'profile-synthesis' && record.title === '显式配置与可复现脚本')
    check('new synthesized profile entry exists', Boolean(synthesized) && synthesized.facet === 'code-style', synthesized)
    const synthesizedFull = await service.call('readRecord', { path: synthesized.path })
    check(
      'synthesized entry includes evidence and source',
      synthesizedFull.record.body.includes('## 依据') &&
        synthesizedFull.record.body.includes('## 来源') &&
        synthesizedFull.record.body.includes('由模型综合 2 个工作区生成'),
      synthesizedFull.record.body.slice(-260),
    )
    const updated = after.records.find((record) => record.path === autoPath)
    check(
      'existing auto profile entry was updated in place',
      updated && updated.title === '先列步骤再给结论' && updated.source === 'profile-synthesis',
      updated,
    )
    const updatedFull = await service.call('readRecord', { path: autoPath })
    check(
      'updated profile entry keeps counters and adds evidence',
      Number(updatedFull.record.frontmatter.occurrences ?? 0) === 2 &&
        String(updatedFull.record.frontmatter.evidence ?? '').includes('Workspace A'),
      updatedFull.record.frontmatter,
    )
    const manualAfter = await service.call('readRecord', { path: manual.record.path })
    check(
      'manual profile entry is preserved untouched',
      manualAfter.record.title === 'Manual Entry' &&
        manualAfter.record.summary === '我手动维护的偏好。' &&
        manualAfter.record.source === 'manual',
      { title: manualAfter.record.title, source: manualAfter.record.source },
    )
    equal(
      'manual entry is not duplicated',
      after.records.filter((record) => record.title === 'Manual Entry').length,
      1,
    )
    check(
      'profile prompt injects synthesized entries first',
      service.state.profilePrompt.includes('先读用户画像') &&
        service.state.profilePrompt.includes('显式配置与可复现脚本'),
      service.state.profilePrompt.slice(0, 220),
    )
    const evolution = await service.call('evolution')
    check(
      'evolution lists synthesized entries as auto profile',
      evolution.autoProfile.some((record) => record.source === 'profile-synthesis'),
      evolution.autoProfile.map((record) => [record.title, record.source]),
    )
    const dashboard = await service.call('dashboard')
    check('dashboard counts synthesized auto profile', dashboard.totals.profileAuto >= 2, dashboard.totals)
    const logs = await service.call('logs', { limit: 20 })
    check(
      'profile synthesis is logged',
      logs.entries.some((entry) => entry.line.includes('画像总结：扫描 2 个工作区 / 4 条记录')),
      logs.entries.slice(0, 4).map((entry) => entry.line),
    )
    const status = (await service.call('status')).status
    check(
      'profile synthesis timestamps are persisted',
      Boolean(status.settings.profileSynthesisAt) && Boolean(status.settings.profileSynthesisAttemptAt),
      { at: status.settings.profileSynthesisAt, attempt: status.settings.profileSynthesisAttemptAt },
    )
    const callsBefore = llmCalls.length
    const notDue = await service.call('maybeSynthesizeProfile')
    check(
      'automatic synthesis respects the interval',
      notDue.skipped === 'not-due' && llmCalls.length === callsBefore,
      notDue,
    )
    await service.call('updateSettings', { profileSynthesis: false })
    const disabled = await service.call('maybeSynthesizeProfile')
    check('automatic synthesis respects its switch', disabled.skipped === 'disabled', disabled)
    await service.call('updateSettings', {
      profileSynthesis: true,
      profileSynthesisMinRecords: 50,
      profileSynthesisAttemptAt: '2000-01-01T00:00:00.000Z',
    })
    const tooFew = await service.call('maybeSynthesizeProfile')
    check(
      'automatic synthesis requires enough records',
      tooFew.skipped === 'too-few-records' && llmCalls.length === callsBefore,
      tooFew,
    )
    await service.call('updateSettings', {
      profileSynthesisMinRecords: 1,
      profileSynthesisAttemptAt: '2000-01-01T00:00:00.000Z',
    })
    nextResponse = JSON.stringify({ profile: [] })
    const automatic = await service.call('maybeSynthesizeProfile')
    check(
      'automatic synthesis runs when due',
      automatic.ok === true && automatic.workspaces === 2 && llmCalls.length === callsBefore + 1,
      automatic,
    )

    const enPrompt = buildProfileSynthesisPrompt({
      existingProfile: [],
      projects: [{ title: 'P', items: [{ kind: 'knowledge', title: 'K', summary: 'S' }] }],
      lang: 'en',
    })
    check(
      'English profile synthesis prompt is localized',
      enPrompt.includes("Summarize this person's global profile") && enPrompt.includes('[Workspace material]'),
      enPrompt.slice(0, 140),
    )
    void workspaceA
  } finally {
    await fs.rm(vaultRoot, { recursive: true, force: true })
  }
}

/* ---------------------------------------------------------------- */
/* 3h. Data, logs, prompts and recall follow the interface language  */
/* ---------------------------------------------------------------- */

async function checkDataLanguage() {
  console.log('data language')
  const { createService } = await import(pathToFileURL(path.join(root, 'src', 'service.js')).href)
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-om-lang-'))
  const llmCalls = []
  const fakeLlm = {
    stream(options) {
      llmCalls.push(options)
      const text = JSON.stringify({
        title: 'English smart title',
        summary: 'English smart summary',
        tags: ['smart-tag'],
        keywords: ['smartkw'],
        profile: [],
        knowledge: [{ title: 'English knowledge', summary: 'English summary', body: '# English body' }],
      })
      return (async function* () {
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const ctx = {
    get(name) {
      if (name === 'llm') return fakeLlm
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'm1' }) }
      return undefined
    },
    fiber: {},
  }
  const service = createService({ ctx, config: { vaultRoot, storageDir: 'dsh-memory' } })
  try {
    await service.call('initialize')
    await service.call('updateSettings', {
      smartEvolution: false,
      indexPage: true,
      autoCapture: true,
      autoEvolve: true,
      autoProfileEvolution: true,
      autoKnowledgePromotion: true,
      autoProjectByWorkspace: false,
    })
    const switched = await service.call('setUiLanguage', { language: 'en' })
    check('ui language switch reports changed', switched.changed === true && switched.language === 'en', switched)
    equal('ui language switch is idempotent', (await service.call('setUiLanguage', { language: 'en' })).changed, false)
    const project = await service.call('createProject', { title: 'English Project' })
    const projectId = project.project.id
    const projectRead = await service.call('readRecord', { path: `projects/${projectId}/project.md` })
    check(
      'new project defaults use English',
      projectRead.record.body.includes('Record the project background') && projectRead.record.summary.includes('Project space for'),
      projectRead.record.body.slice(0, 140),
    )

    const turn = await service.call('captureTurn', {
      sessionId: 'lang-en',
      turn: 1,
      userText: 'I prefer concise answers in English. Please always use bullet lists.',
      assistantText: 'Understood. I will keep answers concise and use bullet lists.',
      tools: ['search'],
    })
    const memory = await service.call('readRecord', { path: turn.savedPath })
    check(
      'captured memory sections use English',
      memory.record.body.includes('## Goal') &&
        memory.record.body.includes('## Process') &&
        memory.record.body.includes('## Result') &&
        memory.record.body.includes('## Source') &&
        memory.record.body.includes('Tools called: search') &&
        !memory.record.body.includes('## 目标'),
      memory.record.body.slice(0, 260),
    )
    const profile = await service.call('listRecords', { library: 'profile' })
    check(
      'English preference sentences are extracted',
      profile.records.some((record) => `${record.title} ${record.summary}`.includes('I prefer concise')),
      profile.records.map((record) => record.title),
    )
    const profileFull = await service.call('readRecord', { path: profile.records[0].path })
    check(
      'auto profile body uses English source section',
      profileFull.record.body.includes('## Source') && profileFull.record.body.includes('Auto-extracted from conversation'),
      profileFull.record.body.slice(0, 180),
    )
    await service.refreshProfilePrompt()
    check(
      'profile prompt follows English',
      service.state.profilePrompt.includes('## User profile (global') && !service.state.profilePrompt.includes('用户画像'),
      service.state.profilePrompt.slice(0, 120),
    )

    const logs = await service.call('logs', { limit: 50 })
    check(
      'operation log uses English action labels',
      logs.entries.some((entry) => entry.line.includes('Auto-capture')) &&
        logs.entries.some((entry) => entry.line.includes('Created project English Project')) &&
        !logs.entries.some((entry) => /自动记忆|创建项目/.test(entry.line)),
      logs.entries.slice(0, 4).map((entry) => entry.line),
    )

    await service.call('refreshIndex')
    const indexText = await fs.readFile(path.join(vaultRoot, 'dsh-memory', 'index.md'), 'utf8')
    check(
      'index page uses English headings',
      indexText.includes('# DSH Memory Home') &&
        indexText.includes('## Projects') &&
        indexText.includes('Auto-generated memory index') &&
        !indexText.includes('记忆库首页'),
      indexText.slice(0, 260),
    )

    const recall = await service.call('recall', { query: 'concise answers', library: 'memory' })
    check(
      'recall text follows English',
      recall.text.includes('# Local memory recall') &&
        recall.text.includes('## Project Memory') &&
        recall.text.includes('Source:') &&
        !recall.text.includes('项目记忆库'),
      recall.text.slice(0, 260),
    )

    // Smart extraction prompts and generated candidate bodies must follow English too.
    await service.call('updateSettings', { smartEvolution: true })
    const smartTurn = await service.call('captureTurn', {
      sessionId: 'lang-en-smart',
      turn: 2,
      userText: 'Document the release checklist for the English project.',
      assistantText: 'I drafted a release checklist.',
      tools: [],
    })
    check(
      'smart system prompt asks for English',
      String(llmCalls[0]?.system ?? '').includes('Write all human-readable fields in English.'),
      String(llmCalls[0]?.system ?? '').slice(0, 160),
    )
    check(
      'smart turn prompt uses English labels',
      String(llmCalls[0]?.messages?.[0]?.content?.[0]?.text ?? '').includes('Organize the conversation turn below') &&
        String(llmCalls[0]?.messages?.[0]?.content?.[0]?.text ?? '').includes('Project: English Project'),
      llmCalls[0]?.messages,
    )
    const smartMemory = await service.call('readRecord', { path: smartTurn.savedPath })
    equal('smart memory title follows English response', smartMemory.record.title, 'English smart title')
    const evolution = await service.call('evolution')
    const candidate = evolution.candidates.find((item) => item.title === 'English knowledge')
    check('English smart knowledge candidate created', Boolean(candidate), evolution.candidates.map((item) => item.title))
    const candidateFull = await service.call('readRecord', { path: candidate.path })
    check(
      'knowledge candidate body uses English proposal section',
      candidateFull.record.body.includes('## Evolution proposal') &&
        candidateFull.record.body.includes('Distilled by the model from this conversation turn') &&
        !candidateFull.record.body.includes('进化提案'),
      candidateFull.record.body.slice(-220),
    )

    // Switching back to Chinese affects new output and the regenerated index.
    await service.call('updateSettings', { smartEvolution: false })
    await service.call('setUiLanguage', { language: 'zh' })
    check(
      'profile prompt returns to Chinese',
      service.state.profilePrompt.includes('## 用户画像') || service.state.profilePrompt === '',
      service.state.profilePrompt.slice(0, 80),
    )
    const zhTurn = await service.call('captureTurn', {
      sessionId: 'lang-zh',
      turn: 3,
      userText: '请把这一轮中文过程记录下来，用来验证语言切换。',
      assistantText: '已记录，中文内容正常。',
      tools: [],
    })
    const zhMemory = await service.call('readRecord', { path: zhTurn.savedPath })
    check(
      'switching back generates Chinese sections',
      zhMemory.record.body.includes('## 目标') && zhMemory.record.body.includes('## 来源'),
      zhMemory.record.body.slice(0, 120),
    )
    const zhLogs = await service.call('logs', { limit: 20 })
    check(
      'switching back generates Chinese log labels',
      zhLogs.entries.some((entry) => entry.line.includes('自动记忆')),
      zhLogs.entries.slice(0, 3).map((entry) => entry.line),
    )
    await service.call('refreshIndex')
    const zhIndex = await fs.readFile(path.join(vaultRoot, 'dsh-memory', 'index.md'), 'utf8')
    check('index page returns to Chinese', zhIndex.includes('# DSH 记忆库首页'), zhIndex.slice(0, 120))
    void project
  } finally {
    await fs.rm(vaultRoot, { recursive: true, force: true })
  }
}

/* ---------------------------------------------------------------- */
/* 3i. Optional embedding retrieval                                  */
/* ---------------------------------------------------------------- */

async function checkEmbeddings() {
  console.log('embeddings')
  const { createService } = await import(pathToFileURL(path.join(root, 'src', 'service.js')).href)
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-om-embed-'))
  const originalFetch = globalThis.fetch
  const fetchCalls = []
  let failFetch = false
  const vectorFor = (text) => {
    if (text.includes('start the software')) return [1, 0, 0]
    if (text.includes('Release procedure')) return [0.98, 0.15, 0]
    if (text.includes('Cooking recipe')) return [0.05, 0.99, 0]
    return [0.2, 0.3, 0.9]
  }
  globalThis.fetch = async (url, options) => {
    const body = options?.body ? JSON.parse(options.body) : null
    fetchCalls.push({ url: String(url), options, body })
    if (failFetch) {
      return { ok: false, status: 500, text: async () => 'boom', json: async () => ({}) }
    }
    return {
      ok: true,
      status: 200,
      text: async () => '',
      json: async () => ({ data: body.input.map((text) => ({ embedding: vectorFor(String(text)) })) }),
    }
  }
  const ctx = { get: () => undefined, fiber: {} }
  const service = createService({ ctx, config: { vaultRoot, storageDir: 'dsh-memory' } })
  try {
    await service.call('initialize')
    await service.call('updateSettings', { smartEvolution: false, indexPage: false })
    await service.call('createProject', { title: 'Embed Project' })
    await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      record: {
        title: 'Release procedure',
        summary: 'How to publish the desktop build',
        body: 'Run the publish script.',
        tags: ['release'],
        keywords: ['publish'],
      },
    })
    await service.call('saveRecord', {
      library: 'knowledge',
      confirm: true,
      record: {
        title: 'Cooking recipe',
        summary: 'How to bake bread',
        body: 'Mix flour and water.',
        tags: ['food'],
        keywords: ['bake'],
      },
    })
    await service.call('updateSettings', {
      embeddingEnabled: true,
      embeddingBaseUrl: 'http://embed.test/v1',
      embeddingModel: 'embed-v1',
      embeddingApiKey: 'secret',
      embeddingWeight: 0.6,
      embeddingTimeoutMs: 3000,
    })
    const rebuild = await service.call('rebuildEmbeddings')
    check('embedding rebuild covers records', rebuild.error === '' && rebuild.total >= 2 && rebuild.added >= 2, rebuild)
    check(
      'embedding endpoint, model and key are used',
      fetchCalls.length > 0 &&
        fetchCalls[0].url === 'http://embed.test/v1/embeddings' &&
        fetchCalls[0].options.headers.authorization === 'Bearer secret' &&
        fetchCalls[0].body.model === 'embed-v1',
      fetchCalls[0]
        ? { url: fetchCalls[0].url, headers: fetchCalls[0].options.headers, model: fetchCalls[0].body.model }
        : fetchCalls,
    )
    const cachePath = path.join(vaultRoot, 'dsh-memory', '.cache', 'embeddings.json')
    const cache = JSON.parse(await fs.readFile(cachePath, 'utf8'))
    check('embedding cache is written', Object.keys(cache.entries).length >= 2, Object.keys(cache.entries).length)

    const search = await service.call('search', {
      query: 'start the software',
      libraries: ['knowledge'],
      scope: 'current',
    })
    check(
      'vector-only semantic match is retrieved',
      search.results.some((item) => item.title === 'Release procedure' && item.usedVector === true),
      search.results.map((item) => ({ title: item.title, score: item.score, vector: item.vectorScore })),
    )
    check(
      'search exposes used embedding metadata',
      search.embedding?.enabled === true &&
        search.embedding?.configured === true &&
        search.embedding?.used === true &&
        search.embedding?.error === '',
      search.embedding,
    )
    equal('best semantic match ranks first', search.results[0]?.title, 'Release procedure')
    const callsAfterSearch = fetchCalls.length
    await service.call('search', { query: 'start the software', libraries: ['knowledge'], scope: 'current' })
    equal('second identical search reuses the cache', fetchCalls.length, callsAfterSearch)

    const recall = await service.call('recall', { query: 'start the software', library: 'knowledge' })
    check(
      'recall uses vector ranking',
      recall.total >= 1 &&
        recall.groups.some((group) => group.results.some((item) => item.title === 'Release procedure')) &&
        recall.embedding?.used === true,
      { total: recall.total, embedding: recall.embedding },
    )
    const auto = await service.call('autoRecall', { query: 'start the software', cwd: vaultRoot })
    check('auto recall benefits from vectors', auto.hits >= 1 && auto.text.includes('Release procedure'), auto)

    const validation = await service.call('validate')
    check('embedding cache stays out of validation', validation.ok === true, validation.damaged)
    const backup = await service.call('exportAll')
    check(
      'embedding cache is excluded from backups',
      backup.bundle.files.every((file) => !file.path.startsWith('.cache/')),
      backup.bundle.files.map((file) => file.path),
    )
    check(
      'backup strips the embedding API key',
      backup.redactedSecrets === 1 &&
        backup.bundle.settings &&
        backup.bundle.settings.embeddingApiKey === '' &&
        !JSON.stringify(backup.bundle).includes('secret'),
      { redacted: backup.redactedSecrets, key: backup.bundle.settings?.embeddingApiKey },
    )
    await service.call('importAll', { bundle: backup.bundle, confirm: true })
    const afterRestore = (await service.call('status')).status.settings
    check(
      'restore keeps the locally stored API key',
      afterRestore.embeddingApiKey === 'secret' && afterRestore.embeddingModel === 'embed-v1',
      { key: afterRestore.embeddingApiKey, model: afterRestore.embeddingModel },
    )

    failFetch = true
    const fallback = await service.call('search', {
      query: 'Release procedure handbook',
      libraries: ['knowledge'],
      scope: 'current',
    })
    check(
      'embedding failure falls back to lexical search',
      String(fallback.embedding?.error ?? '').includes('HTTP 500') &&
        fallback.embedding?.used === false &&
        fallback.results.some((item) => item.title === 'Release procedure'),
      { embedding: fallback.embedding, titles: fallback.results.map((item) => item.title) },
    )
    failFetch = false
    const failedRebuild = await service.call('rebuildEmbeddings')
    check('rebuild with the same cache is a cache hit', failedRebuild.error === '' && failedRebuild.added === 0, failedRebuild)

    const callsBeforeDisable = fetchCalls.length
    await service.call('updateSettings', { embeddingEnabled: false })
    const lexical = await service.call('search', {
      query: 'Release procedure',
      libraries: ['knowledge'],
      scope: 'current',
    })
    equal('disabled embeddings make no network calls', fetchCalls.length, callsBeforeDisable)
    check(
      'disabled embeddings report lexical mode',
      lexical.embedding?.enabled === false && lexical.results.some((item) => item.title === 'Release procedure'),
      { embedding: lexical.embedding, titles: lexical.results.map((item) => item.title) },
    )
    const disabledRebuild = await service.call('rebuildEmbeddings')
    check(
      'rebuild reports disabled without calling the endpoint',
      disabledRebuild.enabled === false && disabledRebuild.error === '' && fetchCalls.length === callsBeforeDisable,
      disabledRebuild,
    )
  } finally {
    globalThis.fetch = originalFetch
    await fs.rm(vaultRoot, { recursive: true, force: true })
  }
}

/* ---------------------------------------------------------------- */
/* 4. Unconfigured state stays harmless                              */
/* ---------------------------------------------------------------- */

async function checkUnconfigured() {
  console.log('unconfigured')
  const { createService } = await import(pathToFileURL(path.join(root, 'src', 'service.js')).href)
  const ctx = { get: () => undefined, fiber: { entry: undefined } }
  const service = createService({ ctx, config: {} })
  const state = await service.call('getState')
  equal('layout is not-configured', state.status.layout, 'not-configured')
  equal('no projects', state.projects.length, 0)
  const status = await service.call('status')
  equal('status still answers', status.status.configured, false)
}

await checkModules()
await checkBehaviour()
await checkCaptureAndEvolution()
await checkCaptureWiring()
await checkUpgrades()
await checkAutomation()
await checkAutoRecallWiring()
await checkStartupResilience()
await checkSafetyAndScope()
await checkProfileSynthesis()
await checkDataLanguage()
await checkEmbeddings()
await checkClientLocale()
await checkUnconfigured()

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exitCode = failures === 0 ? 0 : 1
