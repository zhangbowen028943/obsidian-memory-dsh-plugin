/**
 * Project manager.
 *
 * A project is one directory: `projects/{projectId}/`, holding `project.md`
 * (its own record), `knowledge/`, and `record/`. Directory scanning is the only
 * project registry, so the vault stays the single source of truth and external
 * edits are picked up on refresh.
 */

import { asText, parseDocument, stringifyDocument } from './frontmatter.js'
import { pick } from './i18n.js'
import { nowIso, slugifyTitle } from './util.js'
import { VaultError } from './vault.js'
import { readRecord } from './records.js'

export const PROJECTS_DIR = 'projects'
export const PROJECT_FILE = 'project.md'
export const PROJECT_STATUS = ['active', 'archived']

export function projectMetaPath(projectId) {
  return `${PROJECTS_DIR}/${projectId}/${PROJECT_FILE}`
}

export function projectKnowledgeDir(projectId) {
  return `${PROJECTS_DIR}/${projectId}/knowledge`
}

export function projectRecordDir(projectId) {
  return `${PROJECTS_DIR}/${projectId}/record`
}

/** Ensures the three fixed directories of one project exist. */
export async function ensureProjectDirs(vault, projectId) {
  if (!/^[\p{L}\p{N}._-]+$/u.test(projectId)) {
    throw new VaultError('INVALID_PROJECT_ID', `不合法项目 ID：${projectId}`)
  }
  await vault.writeText(projectMetaPath(projectId), await readProjectRaw(vault, projectId))
  await vault.writeText(`${projectKnowledgeDir(projectId)}/.keep`, '')
  await vault.writeText(`${projectRecordDir(projectId)}/.keep`, '')
}

async function readProjectRaw(vault, projectId) {
  const path = projectMetaPath(projectId)
  try {
    const raw = await vault.readText(path)
    return raw
  } catch (error) {
    if (error && error.code === 'NOT_FOUND') {
      const now = nowIso()
      return stringifyDocument(
        {
          id: projectId,
          type: 'project',
          title: projectId,
          status: 'active',
          tags: [],
          keywords: [],
          created: now,
          updated: now,
          summary: `项目 ${projectId}`,
        },
        `# ${projectId}\n`,
      )
    }
    throw error
  }
}

/** Reads one project's metadata record, or throws when it does not exist. */
export async function readProject(vault, projectId) {
  const path = projectMetaPath(projectId)
  if (!(await vault.exists(path))) throw new VaultError('PROJECT_NOT_FOUND', `项目不存在：${projectId}`)
  return readRecord(vault, path, 'project')
}

async function countMarkdown(vault, dir) {
  const files = await vault.listMarkdown(dir, 4000)
  return files.filter((file) => !file.split('/').pop().startsWith('.')).length
}

/** Lists projects with per-library counts, archived ones included. */
export async function listProjects(vault) {
  await vault.ensureLayout()
  const entries = await vault.listDir(PROJECTS_DIR)
  const projects = []
  for (const entry of entries) {
    if (!entry.dir || entry.name.startsWith('.')) continue
    const projectId = entry.name
    try {
      const record = await readProject(vault, projectId)
      const [knowledgeCount, memoryCount] = await Promise.all([
        countMarkdown(vault, projectKnowledgeDir(projectId)),
        countMarkdown(vault, projectRecordDir(projectId)),
      ])
      projects.push({
        id: projectId,
        title: record.title,
        status: record.status || 'active',
        description: record.summary,
        created: record.created,
        updated: record.updated,
        tags: record.tags,
        workspace: record.frontmatter.workspace ?? '',
        knowledgeCount,
        memoryCount,
      })
    } catch {
      projects.push({
        id: projectId,
        title: projectId,
        status: 'active',
        description: '项目元数据缺失或损坏',
        created: '',
        updated: '',
        tags: [],
        knowledgeCount: 0,
        memoryCount: 0,
        damaged: true,
      })
    }
  }
  return projects.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1
    return String(b.updated).localeCompare(String(a.updated))
  })
}

async function uniqueProjectId(vault, title) {
  const base = slugifyTitle(title)
  let candidate = base
  let suffix = 1
  while (true) {
    const exists = await vault.exists(projectMetaPath(candidate))
    if (!exists) {
      const entries = await vault.listDir(PROJECTS_DIR)
      if (!entries.some((entry) => entry.name === candidate)) return candidate
    }
    suffix += 1
    candidate = `${base}-${suffix}`
  }
}

/** Creates `projects/{id}/` with its metadata, knowledge, and record folders. */
export async function createProject(vault, { title, description = '', workspace = '', lang = 'zh' }) {
  const cleanTitle = asText(title)
  if (cleanTitle === '') throw new VaultError('INVALID_PROJECT', '项目名称不能为空')
  await vault.ensureLayout()
  const projectId = await uniqueProjectId(vault, cleanTitle)
  const now = nowIso()
  const content = stringifyDocument(
    {
      id: projectId,
      type: 'project',
      title: cleanTitle,
      status: 'active',
      tags: [],
      keywords: [],
      created: now,
      updated: now,
      summary: asText(description) || pick(lang, `${cleanTitle} 的项目空间`, `Project space for ${cleanTitle}`),
      ...(asText(workspace) ? { workspace: asText(workspace) } : {}),
    },
    `# ${cleanTitle}\n\n${asText(description) || pick(lang, '在此记录项目背景、目标与约定。', 'Record the project background, goals, and conventions here.')}\n`,
  )
  await vault.writeText(projectMetaPath(projectId), content)
  await vault.writeText(`${projectKnowledgeDir(projectId)}/.keep`, '')
  await vault.writeText(`${projectRecordDir(projectId)}/.keep`, '')
  return readProject(vault, projectId)
}

/** Updates the project metadata record (title, description, tags). */
export async function updateProject(vault, projectId, patch) {
  const record = await readProject(vault, projectId)
  const header = {
    ...record.frontmatter,
    id: projectId,
    type: 'project',
    title: asText(patch.title) || record.title,
    summary: patch.description !== undefined ? asText(patch.description) : record.summary,
    tags: Array.isArray(patch.tags) ? patch.tags : record.tags,
    updated: nowIso(),
  }
  const body = typeof patch.body === 'string' ? patch.body : record.body
  await vault.writeText(projectMetaPath(projectId), stringifyDocument(header, body))
  return readProject(vault, projectId)
}

/** Archives or restores a project without touching its records. */
export async function setProjectStatus(vault, projectId, status) {
  if (!PROJECT_STATUS.includes(status)) throw new VaultError('INVALID_STATUS', `未知项目状态：${status}`)
  const record = await readProject(vault, projectId)
  const header = { ...record.frontmatter, id: projectId, status, updated: nowIso() }
  await vault.writeText(projectMetaPath(projectId), stringifyDocument(header, record.body))
  return readProject(vault, projectId)
}

/** Moves the whole project directory into the managed trash. */
export async function deleteProject(vault, projectId) {
  await readProject(vault, projectId)
  const trashed = await vault.toTrash(`${PROJECTS_DIR}/${projectId}`)
  return { projectId, trashedTo: trashed }
}

/** Resolves a project id, or returns '' when none is selected and none exist. */
export async function resolveProject(vault, requestedId) {
  const want = asText(requestedId)
  if (want !== '') {
    const record = await readProject(vault, want)
    return record
  }
  const projects = await listProjects(vault)
  const firstActive = projects.find((project) => project.status === 'active') ?? projects[0]
  if (!firstActive) return undefined
  return readProject(vault, firstActive.id)
}

/** Exports one project's knowledge and memory as a self-contained JSON document. */
export async function exportProject(vault, projectId) {
  const project = await readProject(vault, projectId)
  const collect = async (dir) => {
    const files = await vault.listMarkdown(dir, 4000)
    const records = []
    for (const file of files) {
      if (file.split('/').pop().startsWith('.')) continue
      try {
        const record = await readRecord(vault, file, '')
        const { frontmatter, ...rest } = record
        records.push({ ...rest, path: file.slice(dir.length + 1) })
      } catch {
        continue
      }
    }
    return records
  }
  const [knowledge, memory] = await Promise.all([
    collect(projectKnowledgeDir(projectId)),
    collect(projectRecordDir(projectId)),
  ])
  return {
    format: 'dsh-obsidian-memory/project',
    version: 1,
    exportedAt: nowIso(),
    project: {
      id: project.id,
      title: project.title,
      description: project.summary,
      status: project.status,
      created: project.created,
      tags: project.tags,
    },
    knowledge,
    memory,
  }
}

/**
 * Imports a project export. A colliding project id is merged into the existing
 * project, and identical record ids are overwritten in place.
 */
export async function importProject(vault, bundle, { projectId } = {}) {
  if (!bundle || bundle.format !== 'dsh-obsidian-memory/project') {
    throw new VaultError('INVALID_IMPORT', '不是本插件导出的项目文件')
  }
  const source = bundle.project ?? {}
  const targetId = asText(projectId) || (await uniqueProjectId(vault, source.title || source.id || '导入项目'))
  let created = false
  if (!(await vault.exists(projectMetaPath(targetId)))) {
    await createProject(vault, { title: source.title || targetId, description: source.description || '' })
    created = true
  }
  const write = async (dir, items) => {
    let count = 0
    for (const item of items ?? []) {
      if (!item || typeof item !== 'object') continue
      const path = `${dir}/${asText(item.id) || slugifyTitle(item.title)}.md`
      const header = {
        id: asText(item.id) || slugifyTitle(item.title),
        type: item.type || (dir.includes('/knowledge') ? 'knowledge' : 'memory'),
        title: asText(item.title) || '未命名',
        tags: item.tags ?? [],
        keywords: item.keywords ?? [],
        status: item.status || 'active',
        created: item.created || nowIso(),
        updated: nowIso(),
        summary: item.summary || '',
        project: targetId,
      }
      await vault.writeText(path, stringifyDocument(header, item.body ?? ''))
      count += 1
    }
    return count
  }
  const knowledgeCount = await write(projectKnowledgeDir(targetId), bundle.knowledge)
  const memoryCount = await write(projectRecordDir(targetId), bundle.memory)
  return { projectId: targetId, created, knowledgeCount, memoryCount }
}
