/**
 * Automatic recall injection.
 *
 * On every real user message, the plugin computes a small project-scoped recall
 * in the background. Before the next model step is admitted (`agent/pre-step`),
 * the pending recall is awaited (bounded), and a dynamic system-prompt context
 * reads the result for that session. This makes stored knowledge and process
 * memory available without an explicit tool call, while the profile keeps its
 * own prompt section.
 *
 * Failures are contained: recall never blocks a step longer than the timeout and
 * the prompt context simply returns an empty string when nothing matched.
 */

import { blocksToText } from './evolve.js'

const RECALL_WAIT_MS = 3000
const MAX_TRACKED_SESSIONS = 100

export function registerAutoRecall(ctx, service) {
  const entries = new Map()

  const startRecall = (session, query) => {
    const id = String(session.id)
    if (query.length < 2) return
    const entry = { query, text: '', pending: null }
    entries.set(id, entry)
    if (entries.size > MAX_TRACKED_SESSIONS) {
      const oldest = entries.keys().next().value
      if (oldest !== undefined) entries.delete(oldest)
    }
    entry.pending = Promise.resolve()
      .then(() => service.call('autoRecall', { cwd: session.header?.cwd, query }))
      .then((result) => {
        entry.text = result?.text || ''
        return result
      })
      .catch(() => {
        entry.text = ''
        return null
      })
  }

  const onEvent = (session, event) => {
    try {
      if (!session || !event) return
      const origin = session.header?.origin
      if (origin === 'subagent' || origin === 'side') return
      if (event.type !== 'user/message') return
      const message = event.data
      if (!message || message.source?.kind !== 'user') return
      const text = blocksToText(message.content).trim()
      if (text === '') return
      startRecall(session, text)
    } catch {
      // Never disturb session event dispatch.
    }
  }

  const onDisposed = (session) => {
    if (session?.id) entries.delete(String(session.id))
  }

  const disposePreStep = ctx.on('agent/pre-step', async (payload, next) => {
    try {
      const id = payload?.agent?.id
      if (id !== undefined && id !== null) {
        const entry = entries.get(String(id))
        if (entry && entry.pending) {
          await Promise.race([
            entry.pending,
            new Promise((resolve) => {
              const timer = setTimeout(resolve, RECALL_WAIT_MS)
              if (typeof timer.unref === 'function') timer.unref()
            }),
          ])
        }
      }
    } catch {
      // Continue the step regardless of recall failures.
    }
    return next()
  })

  let disposeContext = () => {}
  let contextTimer = null
  let closed = false
  const attachContext = () => {
    if (closed) return
    const systemPrompt = ctx.get('systemPrompt')
    if (systemPrompt && typeof systemPrompt.context === 'function') {
      try {
        disposeContext = systemPrompt.context({
          name: 'obsidian-memory:auto-recall',
          order: 45,
          required: false,
          text: (assemble) => {
            const id = assemble?.session?.id
            if (id === undefined || id === null) return ''
            return entries.get(String(id))?.text || ''
          },
        })
        return
      } catch {
        disposeContext = () => {}
      }
    }
    // The prompt registry may mount after this plugin on a cold start.
    contextTimer = setTimeout(attachContext, 400)
    if (typeof contextTimer.unref === 'function') contextTimer.unref()
  }
  attachContext()

  const disposeEvent = ctx.on('session/event', onEvent)
  const disposeSession = ctx.on('session/disposed', onDisposed)

  return () => {
    closed = true
    if (contextTimer) clearTimeout(contextTimer)
    try {
      disposeEvent?.()
    } catch {
      /* ignore */
    }
    try {
      disposeSession?.()
    } catch {
      /* ignore */
    }
    try {
      disposePreStep?.()
    } catch {
      /* ignore */
    }
    try {
      disposeContext?.()
    } catch {
      /* ignore */
    }
    entries.clear()
  }
}
