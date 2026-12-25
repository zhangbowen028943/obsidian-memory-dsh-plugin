/**
 * Automatic conversation capture.
 *
 * Subscribes to the committed session log (`session/event`), buffers one turn
 * per session, and at `turn/end` hands the turn to the service for memory
 * storage. Listener failures are contained: capture must never disturb a
 * running session, and the service performs all filesystem work asynchronously.
 *
 * Only messages the person actually sent are captured. Context injected by
 * plugins (mnemon, profile sections, steering from other agents) carries a
 * different `source.kind` and is intentionally ignored, and subagent/side
 * sessions are skipped so their transcripts do not duplicate the main log.
 */

import { blocksToText } from './evolve.js'

/** Registry of in-flight turns, keyed by session id. */
export function registerCapture(ctx, service) {
  const buffers = new Map()

  /**
   * Rebuilds one turn from the committed session log. This keeps capture correct
   * when the plugin is reloaded mid-turn (the in-memory buffer would be lost) and
   * when a turn's events arrived before this listener was attached.
   */
  const collectFromSession = (session, turn) => {
    try {
      if (!session || typeof session.snapshotEvents !== 'function') return null
      const events = session.snapshotEvents()
      if (!events || events.length === 0) return null
      let startIndex = -1
      for (let index = events.length - 1; index >= 0; index -= 1) {
        const item = events[index]
        if (item.type === 'turn/start' && Number(item.data?.turn) === Number(turn)) {
          startIndex = index
          break
        }
      }
      if (startIndex === -1) return null
      const users = []
      const assistants = []
      const tools = []
      for (let index = startIndex + 1; index < events.length; index += 1) {
        const item = events[index]
        if (item.type === 'turn/end') break
        if (item.type === 'user/message') {
          if (item.data?.source?.kind === 'user') {
            const text = blocksToText(item.data?.content)
            if (text !== '') users.push(text)
          }
        } else if (item.type === 'assistant/message') {
          const text = blocksToText(item.data?.message?.content)
          if (text !== '') assistants.push(text)
        } else if (item.type === 'tool/call') {
          const name = item.data?.name
          if (name) tools.push(String(name))
        }
      }
      return { users, assistants, tools }
    } catch {
      return null
    }
  }

  const bufferFor = (session) => {
    const id = String(session?.id ?? '')
    let buffer = buffers.get(id)
    if (!buffer) {
      buffer = { turn: 0, users: [], assistants: [], tools: [], cwd: session?.header?.cwd }
      buffers.set(id, buffer)
    }
    return buffer
  }

  const onEvent = (session, event) => {
    if (!session || !event || typeof event.type !== 'string') return
    const origin = session.header?.origin
    if (origin === 'subagent' || origin === 'side') return
    try {
      if (event.type === 'turn/start') {
        const previous = buffers.get(String(session.id))
        const carry = previous && previous.turn === 0 ? previous.users : []
        buffers.set(String(session.id), {
          turn: Number(event.data?.turn) || 0,
          users: carry,
          assistants: [],
          tools: [],
          cwd: session.header?.cwd,
        })
        return
      }
      if (event.type === 'turn/end') {
        const id = String(session.id)
        const buffer = buffers.get(id)
        buffers.delete(id)
        const reason = event.data?.reason?.kind
        if (reason === 'forked') return
        const turn = Number(event.data?.turn) || buffer?.turn || 0
        // Prefer the committed log so a plugin reload during the turn cannot
        // lose the user message or earlier assistant text; fall back to the
        // in-memory buffer for runtimes without session snapshots.
        const reconstructed = collectFromSession(session, turn)
        const users = reconstructed ? reconstructed.users : buffer?.users ?? []
        const assistants = reconstructed ? reconstructed.assistants : buffer?.assistants ?? []
        const tools = reconstructed && reconstructed.tools.length > 0 ? reconstructed.tools : buffer?.tools ?? []
        if (!buffer && !reconstructed) return
        const userText = users.join('\n\n').trim()
        const assistantText = assistants.filter(Boolean).join('\n\n').trim()
        if (userText === '' && assistantText === '') return
        const pending = service.call('captureTurn', {
          sessionId: id,
          cwd: buffer?.cwd || session.header?.cwd,
          turn,
          userText,
          assistantText,
          tools,
          reason: typeof reason === 'string' ? reason : '',
        })
        if (pending && typeof pending.catch === 'function') pending.catch(() => {})
        return
      }
      if (event.type === 'user/message') {
        const message = event.data
        if (!message || message.source?.kind !== 'user') return
        const text = blocksToText(message.content)
        if (text !== '') bufferFor(session).users.push(text)
        return
      }
      if (event.type === 'assistant/message') {
        const text = blocksToText(event.data?.message?.content)
        if (text !== '') bufferFor(session).assistants.push(text)
        return
      }
      if (event.type === 'tool/call') {
        const name = event.data?.name
        if (name) bufferFor(session).tools.push(String(name))
        return
      }
    } catch {
      // Never let capture break the session event dispatch.
    }
  }

  const onDisposed = (session) => {
    if (session?.id) buffers.delete(String(session.id))
  }

  return ctx.effect(() => {
    const disposeEvent = ctx.on('session/event', onEvent)
    const disposeSession = ctx.on('session/disposed', onDisposed)
    return () => {
      disposeEvent?.()
      disposeSession?.()
      buffers.clear()
    }
  })
}
