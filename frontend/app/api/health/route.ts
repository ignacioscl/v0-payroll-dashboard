import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'

import { getBackendApiBaseUrl } from '@/lib/backend-upstream'
import { fetchWithHeadersTimeout, timeoutError } from '@/lib/upstream-fetch'
import { upstreamErrorResponse } from '@/lib/upstream-error'
import { PRO_HEALTH_MAX_BYTES, PRO_HEALTH_TIMEOUT_MS } from '@/lib/upstream-timeouts'

/**
 * GET /api/health — chequeo del monitor de SRS (plans/plan-srs-monitoreo en el repo srs.com).
 *
 * Pide la clave del monitor (`X-SRS-Monitor-Token` contra `SRS_MONITOR_TOKEN`) y recién entonces llama al
 * `GET /api/health` de Nest (Terminus, ping a la base de 3 s), que no se expone afuera del compose. Responde:
 * 200 si Nest dice `status: ok` y la base `up`; 503 si Nest responde 503; 504 si Nest no contesta a tiempo (encabezados
 * y cuerpo); 502 si no se llega a Nest o contesta otra cosa. Nunca reenvía el cuerpo de Nest.
 */

const PRO = 'pro'
const noStore = { 'Cache-Control': 'no-store' }

function respond(status: number, body: Record<string, string>) {
  return NextResponse.json({ service: PRO, ...body }, { status, headers: noStore })
}

/** Falla de transporte o tiempo vencido: 502/504 con el `{ error }` saneado de siempre (regla payroll-api-proxy), sin cache. */
function transportError(err: unknown) {
  const res = upstreamErrorResponse(err)
  res.headers.set('Cache-Control', 'no-store')
  return res
}

function validToken(received: string | null): boolean {
  const expected = process.env.SRS_MONITOR_TOKEN ?? ''
  if (!expected || !received) return false
  const a = Buffer.from(received)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Lee el cuerpo con tope de bytes y hasta `deadline`. Tira TimeoutError si se vence, Error si se pasa del tope. */
async function readLimited(response: Response, deadline: number): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw timeoutError(PRO_HEALTH_TIMEOUT_MS)
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(timeoutError(PRO_HEALTH_TIMEOUT_MS)), remaining)
      })
      const { done, value } = await Promise.race([reader.read(), timeout]).finally(() => clearTimeout(timer))
      if (done) break
      size += value.byteLength
      if (size > PRO_HEALTH_MAX_BYTES) throw new Error('health body too large')
      chunks.push(value)
    }
  } finally {
    reader.cancel().catch(() => undefined)
  }
  return Buffer.concat(chunks).toString('utf-8')
}

function terminusOk(text: string): boolean {
  try {
    const json = JSON.parse(text) as { status?: unknown; info?: { database?: { status?: unknown } } }
    return json.status === 'ok' && json.info?.database?.status === 'up'
  } catch {
    return false
  }
}

export async function GET(request: NextRequest) {
  if (!validToken(request.headers.get('x-srs-monitor-token'))) {
    return respond(401, { status: 'unauthorized' })
  }

  const deadline = Date.now() + PRO_HEALTH_TIMEOUT_MS
  let upstream: Response
  try {
    upstream = await fetchWithHeadersTimeout(
      `${getBackendApiBaseUrl()}/api/health`,
      { cache: 'no-store', redirect: 'manual', signal: request.signal },
      PRO_HEALTH_TIMEOUT_MS,
    )
  } catch (err) {
    return transportError(err)
  }

  // Nest con la base caída responde 503 (su filtro global cambia el cuerpo): se decide por el código.
  if (upstream.status === 503) {
    upstream.body?.cancel().catch(() => undefined)
    return respond(503, { status: 'unavailable' })
  }
  if (upstream.status !== 200) {
    upstream.body?.cancel().catch(() => undefined)
    console.error('pro health: unexpected backend status', { status: upstream.status })
    return respond(502, { status: 'unavailable' })
  }

  let text: string
  try {
    text = await readLimited(upstream, deadline)
  } catch (err) {
    return transportError(err)
  }
  if (!terminusOk(text)) {
    console.error('pro health: unexpected backend body')
    return respond(502, { status: 'unavailable' })
  }
  return respond(200, { status: 'ok' })
}
