import { NextRequest, NextResponse } from 'next/server'
import { getSrsSession } from '@/lib/auth/session'
import { fetchBackend } from '@/lib/backend-upstream'
import { SRS_CLIENT_IP_HEADER, clientIpFromRequest } from '@/lib/client-ip'
import { proxyResponseBody, securityHeadersFrom } from '@/lib/proxy-response'
import { upstreamErrorResponse } from '@/lib/upstream-error'

type RouteContext = { params: Promise<{ path: string[] }> }

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const WO_ACCESS_LOG_PATH = 'work-orders/access-log'

/**
 * Proxy server-side al backend NestJS (KPIs). El browser pega acá (mismo origen),
 * y esta ruta reenvía a http://srs-backend:3020/api/srs/<path> con el token de PHP.
 * El backend valida ese JWT (mismo secret que PHP).
 */
async function handle(request: NextRequest, context: RouteContext) {
  const session = await getSrsSession()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { path } = await context.params
  // Keep list filters (page, term, …). Never forward idDealerProvider from the
  // browser query — Nest resolves provider from JWT+DB; for Admin General/Company
  // (no id_contratista_owner) we inject the session empresa as an internal header.
  const url = new URL(`http://local${request.nextUrl.search}`)
  url.searchParams.delete('idDealerProvider')
  const query = url.search
  const target = `api/srs/${path.map((p) => encodeURIComponent(p)).join('/')}${query}`

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
  const headers: Record<string, string> = {
    'Content-Type': request.headers.get('content-type') ?? 'application/json',
  }
  // Overwrite any client-supplied value: only httpOnly session may set this.
  if (session.user.idDealerProvider && session.user.idDealerProvider > 0) {
    headers['x-srs-dealer-provider'] = String(session.user.idDealerProvider)
  }
  // External user (dealer company): the invoices export writes COMPANY instead of DEALER (D24 of
  // plans/plan-export-invoices-nest). Same rule: only the session sets it, never the browser.
  headers['x-srs-company-type'] = session.user.isCompanyTypeCompany ? '1' : '0'
  // Registro de acceso a Work Orders (plans/plan-wo-v0-e1-lista §17 G1, §18): la IP de origen viaja en un encabezado
  // interno, solo en ese pedido y solo si el borde la garantiza (`TRUSTED_CLIENT_IP_HEADER`). `headers` se arma de cero:
  // un `x-srs-client-ip` que mande el navegador nunca llega al Nest.
  if (request.method === 'POST' && path.join('/') === WO_ACCESS_LOG_PATH) {
    const ip = clientIpFromRequest(request.headers)
    if (ip) headers[SRS_CLIENT_IP_HEADER] = ip
  }

  let upstream: Response
  try {
    upstream = await fetchBackend(target, session.token, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      signal: request.signal,
    })
  } catch (err) {
    // El Nest no contestó a tiempo → 504; caído → 502, con mensaje (antes, 500 vacío).
    return upstreamErrorResponse(err)
  }

  const contentType = upstream.headers.get('content-type') ?? 'application/json'
  const contentDisposition = upstream.headers.get('content-disposition')
  const isBinary =
    contentType.includes('spreadsheetml') ||
    contentType.includes(XLSX_MIME) ||
    Boolean(contentDisposition)

  if (isBinary && upstream.body) {
    const out = new Headers()
    out.set('Content-Type', contentType)
    if (contentDisposition) out.set('Content-Disposition', contentDisposition)
    const contentLength = upstream.headers.get('content-length')
    if (contentLength) out.set('Content-Length', contentLength)
    for (const [k, v] of Object.entries(securityHeadersFrom(upstream))) out.set(k, v)
    return new NextResponse(upstream.body, { status: upstream.status, headers: out })
  }

  const buf = await upstream.arrayBuffer()
  return new NextResponse(proxyResponseBody(upstream.status, buf), {
    status: upstream.status,
    headers: { 'Content-Type': contentType, ...securityHeadersFrom(upstream) },
  })
}

export const GET = handle
export const POST = handle
export const PUT = handle
export const DELETE = handle
