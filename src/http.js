/**
 * Browser bridge.
 *
 * A static Client module cannot reach the Host plugin object directly, so the
 * panel talks to this one exact HTTP route. The route is registered on the Web
 * carrier and re-uses Connection's own trust and browser-cookie check
 * (`requestRejection`), which is the supported way to give another Web route the
 * same Host/Origin and authentication policy as `/api`.
 */

import { VaultError } from './vault.js'

export const API_PATH = '/obsidian-memory/api'
const MAX_BODY_BYTES = 8 * 1024 * 1024

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new VaultError('PAYLOAD_TOO_LARGE', '请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function isLoopbackAuthority(authority) {
  if (!authority) return false
  const host = String(authority).replace(/^\[|\]$/g, '').split(':')[0]
  return host === '127.0.0.1' || host === 'localhost' || host === '::1'
}

/** Fallback guard used only when no Connection service is mounted. */
function fallbackRejection(req) {
  const origin = req.headers.origin
  const host = req.headers.host
  if (req.headers['sec-fetch-site'] === 'cross-site') return 403
  if (origin !== undefined) {
    try {
      const parsed = new URL(origin)
      if (host && parsed.host !== host) return 403
      if (!isLoopbackAuthority(parsed.host)) return 403
      return undefined
    } catch {
      return 403
    }
  }
  return isLoopbackAuthority(host) ? undefined : 403
}

export function registerHttp(ctx, service) {
  const webServer = ctx.get('webServer')
  if (!webServer || typeof webServer.register !== 'function') return () => {}

  const handler = async (req, res) => {
    try {
      const connection = ctx.get('connection')
      let rejection
      try {
        rejection =
          connection && typeof connection.requestRejection === 'function'
            ? connection.requestRejection({ headers: req.headers })
            : fallbackRejection(req)
      } catch {
        rejection = 403
      }
      if (rejection) {
        sendJson(res, rejection, { ok: false, error: '未授权的请求', code: 'UNAUTHORIZED' })
        return
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST', 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: '只接受 POST', code: 'METHOD_NOT_ALLOWED' }))
        return
      }
      const raw = await readBody(req)
      let payload
      try {
        payload = raw.trim() === '' ? {} : JSON.parse(raw)
      } catch {
        sendJson(res, 400, { ok: false, error: '请求体不是合法 JSON', code: 'BAD_REQUEST' })
        return
      }
      const method = typeof payload?.method === 'string' ? payload.method : ''
      if (method === '') {
        sendJson(res, 400, { ok: false, error: '缺少 method', code: 'BAD_REQUEST' })
        return
      }
      try {
        const data = await service.call(method, payload.params ?? {})
        sendJson(res, 200, { ok: true, data })
      } catch (error) {
        const code = error?.code ?? 'ERROR'
        const message = error?.message ?? String(error)
        sendJson(res, 200, { ok: false, code, error: message })
      }
    } catch (error) {
      try {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error), code: 'INTERNAL' })
      } catch {
        res.destroy()
      }
    }
  }

  return webServer.register({ kind: 'exact', path: API_PATH, handler })
}
