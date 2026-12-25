/**
 * Project knowledge library (private per project).
 *
 * Static, reusable knowledge: references, rules, standard procedures, command
 * templates, and technical notes — the "what is it / how should it be done"
 * side of a project. Never process history.
 */

import { listRecords, readRecord, setRecordStatus, toListItem, writeRecord } from './records.js'
import { projectKnowledgeDir } from './projects.js'
import { listProjects } from './projects.js'

export const KNOWLEDGE_TYPE = 'knowledge'

export function knowledgeDir(projectId) {
  return projectKnowledgeDir(projectId)
}

export async function listKnowledge(vault, projectId, options = {}) {
  const records = await listRecords(vault, knowledgeDir(projectId), { type: KNOWLEDGE_TYPE, ...options })
  return records.map(toListItem)
}

export async function readKnowledge(vault, path) {
  return readRecord(vault, path, KNOWLEDGE_TYPE)
}

export async function saveKnowledge(vault, projectId, record) {
  return writeRecord(vault, {
    dir: knowledgeDir(projectId),
    path: record.path,
    record: { ...record, type: KNOWLEDGE_TYPE, project: projectId },
  })
}

export async function setKnowledgeStatus(vault, path, status) {
  return setRecordStatus(vault, path, status, KNOWLEDGE_TYPE)
}

/** Loads every active knowledge record for one project, for recall. */
export async function loadKnowledgeRecords(vault, projectId) {
  return listRecords(vault, knowledgeDir(projectId), { type: KNOWLEDGE_TYPE })
}

/** Loads knowledge from every project; used only when cross-project search is on. */
export async function loadKnowledgeAcrossProjects(vault) {
  const projects = await listProjects(vault)
  const out = []
  for (const project of projects) {
    for (const record of await loadKnowledgeRecords(vault, project.id)) {
      out.push({ ...record, projectId: project.id, projectTitle: project.title })
    }
  }
  return out
}
