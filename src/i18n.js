/**
 * Minimal host-side UI language helpers.
 *
 * The panel follows DSH's locale service and syncs its resolved language
 * (`zh` or `en`; other locales fall back to English) into settings. Host code
 * uses that value for generated Markdown content, operation logs, prompts and
 * recall labels, so the vault and the interface speak the same language.
 */

export const HOST_LANGUAGES = ['zh', 'en']

export function normalizeUiLanguage(value) {
  const raw = String(value ?? '').trim().toLowerCase()
  return raw.startsWith('en') ? 'en' : 'zh'
}

export function uiLanguage(settings) {
  return normalizeUiLanguage(settings?.uiLanguage)
}

/** Picks the string for the active language; unknown languages use Chinese. */
export function pick(language, zh, en) {
  return normalizeUiLanguage(language) === 'en' ? en : zh
}

/** Convenience wrapper for callers that already hold settings. */
export function pickFor(settings, zh, en) {
  return pick(uiLanguage(settings), zh, en)
}
