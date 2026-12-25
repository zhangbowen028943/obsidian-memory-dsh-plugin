/**
 * Project memory library (private per project).
 *
 * Process history: what was done, why, under which context, what went wrong,
 * what was traded away, and what came out — the "what did we already do" side of
 * a project. It is a log, not a reusable skill, and it is never folded into
 * knowledge automatically.
 */

import { listRecords, readRecord, setRecordStatus, toListItem, writeRecord } from './records.js'
import { projectRecordDir } from './projects.js'
import { listProjects } from './projects.js'
import { nowIso } from './util.js'

export const MEMORY_TYPE = 'memory'

export function memoryDir(projectId) {
  return projectRecordDir(projectId)
}

export async function listMemory(vault, projectId, options = {}) {
  const records = await listRecords(vault, memoryDir(projectId), { type: MEMORY_TYPE, ...options })
  return records.map(toListItem)
}

export async function readMemory(vault, path) {
  return readRecord(vault, path, MEMORY_TYPE)
}

export async function saveMemory(vault, projectId, record) {
  return writeRecord(vault, {
    dir: memoryDir(projectId),
    path: record.path,
    record: { ...record, type: MEMORY_TYPE, project: projectId },
  })
}

/**
 * Appends one process record, defaulting the summary to the conversation snippet
 * the caller supplies. Append never edits an existing record.
 */
export async function appendMemory(vault, projectId, entry) {
  return saveMemory(vault, projectId, {
    title: entry.title,
    tags: entry.tags ?? [],
    keywords: entry.keywords ?? [],
    summary: entry.summary ?? '',
    body: entry.body ?? '',
    source: entry.source ?? 'conversation',
    created: entry.created || nowIso(),
  })
}

export async function setMemoryStatus(vault, path, status) {
  return setRecordStatus(vault, path, status, MEMORY_TYPE)
}

export async function loadMemoryRecords(vault, projectId) {
  return listRecords(vault, memoryDir(projectId), { type: MEMORY_TYPE })
}

export async function loadMemoryAcrossProjects(vault) {
  const projects = await listProjects(vault)
  const out = []
  for (const project of projects) {
    for (const record of await loadMemoryRecords(vault, project.id)) {
      out.push({ ...record, projectId: project.id, projectTitle: project.title })
    }
  }
  return out
}
