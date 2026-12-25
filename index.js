/**
 * Host half of the Obsidian memory bundle.
 *
 * The Host owns the vault: every read, write, and containment check happens
 * here. It exposes three things — an authenticated HTTP route for the panel, an
 * agent tool for intent-based recall, and one light system-prompt section for
 * the automatic profile recall.
 */

import { createService } from './src/service.js'
import { registerHttp } from './src/http.js'
import { registerTool } from './src/tool.js'
import { registerPrompt } from './src/prompt.js'
import { registerCapture } from './src/capture.js'
import { registerAutoRecall } from './src/autorecall.js'

/**
 * Waits until an optional Host service exists, then runs one registration.
 *
 * The plugin must not hard-depend on `tools` (or other optional services): on a
 * cold DSH start those services can become ready after the web client has
 * already opened a restored panel, so waiting inside `apply` would delay the
 * panel route and surface as HTTP 405 until a manual refresh. Registering the
 * route immediately and attaching dependent capabilities once their service
 * appears keeps both halves responsive.
 */
function registerWhenServiceReady(ctx, serviceName, register) {
  let disposed = false
  let registration = null
  let timer = null
  const attempt = () => {
    if (disposed || registration) return
    const available = ctx.get(serviceName)
    if (available) {
      try {
        const result = register(available)
        if (typeof result === 'function') registration = result
        return
      } catch {
        // Retry if the registration threw while the service was still settling.
      }
    }
    timer = setTimeout(attempt, 400)
    if (typeof timer.unref === 'function') timer.unref()
  }
  attempt()
  return () => {
    disposed = true
    if (timer) clearTimeout(timer)
    try {
      if (typeof registration === 'function') registration()
    } catch {
      /* ignore */
    }
    registration = null
  }
}

/** Seconds between background profile-digest refreshes. */
const PROFILE_REFRESH_MS = 30_000

export function apply(ctx, config) {
  const service = createService({ ctx, config: config ?? {} })

  // Panel bridge: one exact authenticated route. Register as soon as the web
  // carrier exists so a restored Client panel never sees an unmounted route.
  ctx.effect(() => registerWhenServiceReady(ctx, 'webServer', () => registerHttp(ctx, service)))

  // Model-facing recall tool: registered as soon as the registry becomes ready.
  ctx.effect(() => registerWhenServiceReady(ctx, 'tools', () => registerTool(ctx, service)))

  // Automatic light profile section.
  ctx.effect(() => registerWhenServiceReady(ctx, 'systemPrompt', () => registerPrompt(ctx, service)))

  // Automatic capture of finished conversation turns into project memory.
  registerCapture(ctx, service)

  // Automatic recall: inject relevant project knowledge/memory into each step.
  ctx.effect(() => registerAutoRecall(ctx, service))

  // Follow external Obsidian edits (and keep the profile digest fresh).
  ctx.effect(() => service.watchVault())

  // Build/refresh the Obsidian index page shortly after activation.
  ctx.effect(() => {
    const timer = setTimeout(() => {
      void service.refreshIndexPage()
    }, 1500)
    if (typeof timer.unref === 'function') timer.unref()
    return () => clearTimeout(timer)
  })

  /**
   * Profile synthesis is background maintenance. A missing method, a failing
   * model, or an unexpected rejection must never take the Host process down:
   * this helper always returns void and swears never to throw.
   */
  const kickProfileSynthesis = () => {
    try {
      const result =
        typeof service.maybeSynthesizeProfile === 'function'
          ? service.maybeSynthesizeProfile()
          : service.call('maybeSynthesizeProfile')
      if (result && typeof result.catch === 'function') result.catch(() => {})
    } catch {
      // Never let background synthesis crash the Host.
    }
  }

  // Live agents, so "inject into context" from the panel can reach one.
  ctx.effect(() =>
    ctx.on('agent/created', (payload) => {
      try {
        service.registerAgent(payload?.agent)
      } catch {
        /* registration is advisory */
      }
      // Opening any session/workspace is a natural moment to refresh the
      // cross-workspace profile if it is due; the profile is already injected
      // into the prompt, this only keeps it fresh for later steps/turns.
      kickProfileSynthesis()
    }),
  )
  ctx.effect(() =>
    ctx.on('agent/disposed', (payload) => {
      service.unregisterAgent(payload?.agent)
    }),
  )

  // Periodic cross-workspace profile synthesis (startup kick + periodic check).
  ctx.effect(() => {
    const kick = setTimeout(() => {
      kickProfileSynthesis()
    }, 8000)
    if (typeof kick.unref === 'function') kick.unref()
    const timer = setInterval(() => {
      kickProfileSynthesis()
    }, 120_000)
    if (typeof timer.unref === 'function') timer.unref()
    return () => {
      clearTimeout(kick)
      clearInterval(timer)
    }
  })

  // Warm the digest and keep it close to the vault, including external edits.
  ctx.effect(() => {
    void service.refreshProfilePrompt()
    const timer = setInterval(() => void service.refreshProfilePrompt(), PROFILE_REFRESH_MS)
    if (typeof timer.unref === 'function') timer.unref()
    return () => clearInterval(timer)
  })
}
