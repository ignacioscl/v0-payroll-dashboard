/**
 * GET /api/health (monitor de SRS, plans/plan-srs-monitoreo en srs.com): pide la clave del monitor, llama al health de
 * Nest y responde 200 / 503 / 502 / 504 sin reenviar el cuerpo de Nest. Nest se simula con un servidor HTTP local.
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { GET } from '@/app/api/health/route'
import { UPSTREAM_TIMEOUT_MESSAGE, UPSTREAM_UNREACHABLE_MESSAGE } from '@/lib/upstream-error'
import { PRO_HEALTH_MAX_BYTES, PRO_HEALTH_TIMEOUT_MS } from '@/lib/upstream-timeouts'

const TOKEN = 'clave-de-prueba'
type Mode = 'ok' | 'db-down-200' | '503' | 'html' | 'hang-headers' | 'hang-body' | 'huge' | '500'
let mode: Mode = 'ok'
let hits = 0
let server: http.Server

beforeAll(async () => {
  server = http.createServer((req, res) => {
    hits++
    if (req.url !== '/api/health') return res.writeHead(404).end()
    switch (mode) {
      case 'ok':
        return res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ status: 'ok', info: { database: { status: 'up' } }, error: {}, details: {} }))
      case 'db-down-200':
        return res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ status: 'ok', info: { database: { status: 'down' } } }))
      case '503':
        return res.writeHead(503, { 'Content-Type': 'application/json' }).end('{"statusCode":503,"path":"/api/health"}')
      case 'html':
        return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>Fatal error</html>')
      case '500':
        return res.writeHead(500).end('boom')
      case 'hang-headers':
        return // nunca responde
      case 'hang-body':
        res.writeHead(200, { 'Content-Type': 'application/json' })
        return res.write('{"status":"ok",') // nunca termina
      case 'huge':
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end('x'.repeat(PRO_HEALTH_MAX_BYTES + 10))
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  process.env.BACKEND_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  process.env.SRS_MONITOR_TOKEN = TOKEN
})
afterAll(async () => {
  server.closeAllConnections()
  await new Promise((r) => server.close(r))
})

async function call(token?: string) {
  const headers: Record<string, string> = {}
  if (token !== undefined) headers['x-srs-monitor-token'] = token
  const res = await GET(new NextRequest('http://localhost/api/health', { headers }))
  return { status: res.status, body: await res.json(), cache: res.headers.get('cache-control') }
}

describe('GET /api/health (monitor)', () => {
  it('sin clave o con otra clave: 401 y no llama a Nest', async () => {
    mode = 'ok'
    const before = hits
    expect(await call()).toMatchObject({ status: 401, body: { service: 'pro', status: 'unauthorized' }, cache: 'no-store' })
    expect((await call('otra')).status).toBe(401)
    expect(hits).toBe(before)
  })

  it('sin SRS_MONITOR_TOKEN configurada: 401 siempre', async () => {
    process.env.SRS_MONITOR_TOKEN = ''
    expect((await call('')).status).toBe(401)
    process.env.SRS_MONITOR_TOKEN = TOKEN
  })

  it('Nest sano: 200 ok, sin el cuerpo de Nest', async () => {
    mode = 'ok'
    expect(await call(TOKEN)).toEqual({ status: 200, body: { service: 'pro', status: 'ok' }, cache: 'no-store' })
  })

  it('Nest con la base caída (503): 503', async () => {
    mode = '503'
    expect(await call(TOKEN)).toMatchObject({ status: 503, body: { service: 'pro', status: 'unavailable' } })
  })

  it('Nest contesta otra cosa: 502', async () => {
    for (const m of ['db-down-200', 'html', '500', 'huge'] as Mode[]) {
      mode = m
      expect((await call(TOKEN)).status, m).toBe(502)
    }
  })

  it('Nest no llega: 502 con el error saneado de siempre y sin cache', async () => {
    const url = process.env.BACKEND_API_URL
    process.env.BACKEND_API_URL = 'http://127.0.0.1:1'
    expect(await call(TOKEN)).toEqual({ status: 502, body: { error: UPSTREAM_UNREACHABLE_MESSAGE }, cache: 'no-store' })
    process.env.BACKEND_API_URL = url
  })

  it(
    'Nest no manda los encabezados, o no termina el cuerpo: 504 dentro del tiempo máximo',
    async () => {
      for (const m of ['hang-headers', 'hang-body'] as Mode[]) {
        mode = m
        const t0 = Date.now()
        expect(await call(TOKEN), m).toEqual({ status: 504, body: { error: UPSTREAM_TIMEOUT_MESSAGE }, cache: 'no-store' })
        expect(Date.now() - t0, m).toBeLessThan(PRO_HEALTH_TIMEOUT_MS + 1000)
      }
    },
    3 * PRO_HEALTH_TIMEOUT_MS,
  )
})
