/**
 * Runtime settings.
 *
 * `vaultRoot` and `storageDir` come from the plugin's Loader config (they name
 * where the settings file itself lives). Everything a person may change while
 * the plugin runs lives in `<storage>/settings.json` and needs no restart.
 */

import { nowIso } from './util.js'
import { normalizeUiLanguage } from './i18n.js'

export const SETTINGS_FILE = 'settings.json'

export const DEFAULT_SETTINGS = Object.freeze({
  version: 1,
  /** Per-library recall switches. */
  recall: {
    profile: true,
    knowledge: true,
    memory: true,
  },
  /** Inject a light user-profile section into every system prompt. */
  autoProfileInjection: true,
  /** Character budget of that automatic section. */
  profilePromptBudget: 900,
  /** Allow knowledge/memory recall across projects. */
  crossProjectSearch: false,
  /** Require an explicit confirmation before writing a record. */
  writeConfirm: true,
  /** Blend the lexical similarity score into result ranking. */
  semanticMatch: true,
  /** Default number of results per library / search detail length. */
  maxResults: 8,
  /** Character budget for detailed result snippets in the panel. */
  searchDetailChars: 1200,
  /** Project the panel last switched to. */
  activeProjectId: '',
  /** Automatically record finished conversation turns into the project memory library. */
  autoCapture: true,
  /** Minimum combined user + assistant characters a turn needs to be captured. */
  autoCaptureMinChars: 24,
  /** Run the evolution pass (profile signals, promotion) after a capture. */
  autoEvolve: true,
  /** Extract explicit preference statements into the global profile library. */
  autoProfileEvolution: true,
  /** Propose recurring memories as knowledge candidates (never active on its own). */
  autoKnowledgePromotion: true,
  /** Times a memory must recur or be recalled before it becomes a knowledge candidate. */
  promotionThreshold: 3,
  /** Similarity at or above which a new capture merges into an existing memory. */
  mergeThreshold: 0.55,
  /** Character budget of one captured memory body. */
  captureMaxChars: 4000,
  /** Create or reuse a project for the session's working directory when none is active. */
  autoProjectByWorkspace: true,
  /** Optional model-assisted extraction/reflection; falls back to the extractive path. */
  smartEvolution: true,
  /** Model route override for smart evolution; both empty = current default model. */
  smartProvider: '',
  smartModel: '',
  /** Automatically inject relevant project knowledge/memory into each model step. */
  autoRecall: true,
  autoRecallKnowledge: true,
  autoRecallMemory: true,
  /** Minimum relevance score a hit needs before automatic injection. */
  autoRecallMinScore: 0.25,
  /** Maximum hits per library for automatic injection. */
  autoRecallLimit: 3,
  /** Character budget of the automatic recall block. */
  autoRecallMaxChars: 1200,
  /** Maintain an Obsidian index page (index.md) summarizing the libraries. */
  indexPage: true,
  /** Language for generated data, logs, prompts and recall labels ('zh' | 'en'). */
  uiLanguage: 'zh',
  /** Model-synthesized global profile across all workspaces. */
  profileSynthesis: true,
  /** Minimum minutes between automatic profile syntheses. */
  profileSynthesisIntervalMinutes: 30,
  /** Minimum total knowledge/memory records before an automatic synthesis runs. */
  profileSynthesisMinRecords: 4,
  /** Maximum records sent to the synthesis model in one run. */
  profileSynthesisMaxRecords: 60,
  /** Timestamps for due checks and diagnostics. */
  profileSynthesisAt: '',
  profileSynthesisAttemptAt: '',
  /** Optional embedding retrieval through an OpenAI-compatible /embeddings endpoint. */
  embeddingEnabled: false,
  embeddingBaseUrl: '',
  embeddingModel: '',
  embeddingApiKey: '',
  /** Blend weight of vector similarity in the ranking (0..1). */
  embeddingWeight: 0.5,
  embeddingTimeoutMs: 8000,
  updatedAt: '',
})

function clampInt(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function clampNumber(value, fallback, min, max) {
  const parsed = Number.parseFloat(String(value ?? ''))
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function asBool(value, fallback) {
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return fallback
}

/** Merges unknown input onto the defaults and clamps every numeric field. */
export function normalizeSettings(input) {
  const source = input && typeof input === 'object' ? input : {}
  const recallSource = source.recall && typeof source.recall === 'object' ? source.recall : {}
  return {
    version: 1,
    recall: {
      profile: asBool(recallSource.profile, DEFAULT_SETTINGS.recall.profile),
      knowledge: asBool(recallSource.knowledge, DEFAULT_SETTINGS.recall.knowledge),
      memory: asBool(recallSource.memory, DEFAULT_SETTINGS.recall.memory),
    },
    autoProfileInjection: asBool(source.autoProfileInjection, DEFAULT_SETTINGS.autoProfileInjection),
    profilePromptBudget: clampInt(source.profilePromptBudget, DEFAULT_SETTINGS.profilePromptBudget, 120, 6000),
    crossProjectSearch: asBool(source.crossProjectSearch, DEFAULT_SETTINGS.crossProjectSearch),
    writeConfirm: asBool(source.writeConfirm, DEFAULT_SETTINGS.writeConfirm),
    semanticMatch: asBool(source.semanticMatch, DEFAULT_SETTINGS.semanticMatch),
    maxResults: clampInt(source.maxResults, DEFAULT_SETTINGS.maxResults, 1, 50),
    searchDetailChars: clampInt(source.searchDetailChars, DEFAULT_SETTINGS.searchDetailChars, 300, 4000),
    activeProjectId: typeof source.activeProjectId === 'string' ? source.activeProjectId : '',
    autoCapture: asBool(source.autoCapture, DEFAULT_SETTINGS.autoCapture),
    autoCaptureMinChars: clampInt(source.autoCaptureMinChars, DEFAULT_SETTINGS.autoCaptureMinChars, 0, 4000),
    autoEvolve: asBool(source.autoEvolve, DEFAULT_SETTINGS.autoEvolve),
    autoProfileEvolution: asBool(source.autoProfileEvolution, DEFAULT_SETTINGS.autoProfileEvolution),
    autoKnowledgePromotion: asBool(source.autoKnowledgePromotion, DEFAULT_SETTINGS.autoKnowledgePromotion),
    promotionThreshold: clampInt(source.promotionThreshold, DEFAULT_SETTINGS.promotionThreshold, 1, 50),
    mergeThreshold: clampNumber(source.mergeThreshold, DEFAULT_SETTINGS.mergeThreshold, 0.3, 0.95),
    captureMaxChars: clampInt(source.captureMaxChars, DEFAULT_SETTINGS.captureMaxChars, 400, 20000),
    autoProjectByWorkspace: asBool(source.autoProjectByWorkspace, DEFAULT_SETTINGS.autoProjectByWorkspace),
    smartEvolution: asBool(source.smartEvolution, DEFAULT_SETTINGS.smartEvolution),
    smartProvider: typeof source.smartProvider === 'string' ? source.smartProvider.trim() : '',
    smartModel: typeof source.smartModel === 'string' ? source.smartModel.trim() : '',
    autoRecall: asBool(source.autoRecall, DEFAULT_SETTINGS.autoRecall),
    autoRecallKnowledge: asBool(source.autoRecallKnowledge, DEFAULT_SETTINGS.autoRecallKnowledge),
    autoRecallMemory: asBool(source.autoRecallMemory, DEFAULT_SETTINGS.autoRecallMemory),
    autoRecallMinScore: clampNumber(source.autoRecallMinScore, DEFAULT_SETTINGS.autoRecallMinScore, 0, 1),
    autoRecallLimit: clampInt(source.autoRecallLimit, DEFAULT_SETTINGS.autoRecallLimit, 1, 20),
    autoRecallMaxChars: clampInt(source.autoRecallMaxChars, DEFAULT_SETTINGS.autoRecallMaxChars, 200, 6000),
    indexPage: asBool(source.indexPage, DEFAULT_SETTINGS.indexPage),
    uiLanguage: normalizeUiLanguage(source.uiLanguage),
    profileSynthesis: asBool(source.profileSynthesis, DEFAULT_SETTINGS.profileSynthesis),
    profileSynthesisIntervalMinutes: clampInt(
      source.profileSynthesisIntervalMinutes,
      DEFAULT_SETTINGS.profileSynthesisIntervalMinutes,
      1,
      1440,
    ),
    profileSynthesisMinRecords: clampInt(
      source.profileSynthesisMinRecords,
      DEFAULT_SETTINGS.profileSynthesisMinRecords,
      1,
      50,
    ),
    profileSynthesisMaxRecords: clampInt(
      source.profileSynthesisMaxRecords,
      DEFAULT_SETTINGS.profileSynthesisMaxRecords,
      10,
      200,
    ),
    profileSynthesisAt: typeof source.profileSynthesisAt === 'string' ? source.profileSynthesisAt : '',
    profileSynthesisAttemptAt: typeof source.profileSynthesisAttemptAt === 'string' ? source.profileSynthesisAttemptAt : '',
    embeddingEnabled: asBool(source.embeddingEnabled, DEFAULT_SETTINGS.embeddingEnabled),
    embeddingBaseUrl: typeof source.embeddingBaseUrl === 'string' ? source.embeddingBaseUrl.trim() : '',
    embeddingModel: typeof source.embeddingModel === 'string' ? source.embeddingModel.trim() : '',
    embeddingApiKey: typeof source.embeddingApiKey === 'string' ? source.embeddingApiKey.trim() : '',
    embeddingWeight: clampNumber(source.embeddingWeight, DEFAULT_SETTINGS.embeddingWeight, 0, 1),
    embeddingTimeoutMs: clampInt(source.embeddingTimeoutMs, DEFAULT_SETTINGS.embeddingTimeoutMs, 1000, 60000),
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : '',
  }
}

/** Reads settings; a missing or damaged file yields defaults instead of failing. */
export async function loadSettings(vault) {
  try {
    const raw = await vault.readText(SETTINGS_FILE)
    return { settings: normalizeSettings(JSON.parse(raw)), damaged: false }
  } catch (error) {
    if (error && (error.code === 'NOT_FOUND' || error.name === 'SyntaxError')) {
      return { settings: normalizeSettings({}), damaged: error.code !== 'NOT_FOUND' }
    }
    throw error
  }
}

/** Writes the merged settings document and returns the effective values. */
export async function saveSettings(vault, patch) {
  const current = (await loadSettings(vault)).settings
  const merged = normalizeSettings({
    ...current,
    ...patch,
    recall: { ...current.recall, ...(patch && patch.recall ? patch.recall : {}) },
    updatedAt: nowIso(),
  })
  await vault.writeText(SETTINGS_FILE, `${JSON.stringify(merged, null, 2)}\n`)
  return merged
}
