import 'server-only'
import { NextResponse } from 'next/server'

import { getSrsSession } from '@/lib/auth/session'
import { fetchBackend } from '@/lib/backend-upstream'
import { getSrsNodeApiBaseUrl } from '@/lib/expense-attachments-server'
import { nestSessionHeaders } from '@/lib/nest-session-headers'
import { upstreamErrorResponse } from '@/lib/upstream-error'
import { fetchWithHeadersTimeout } from '@/lib/upstream-fetch'
import { NODE_WO_FILES_TIMEOUT_MS } from '@/lib/upstream-timeouts'
import {
  isSafeWoFileName,
  nodeWoFilePath,
  nodeWoFilesListPath,
  woFileImageType,
  woFileNames,
  type WoFileKind,
  type WoFilesEnv,
} from '@/lib/work-orders/wo-files'

/**
 * Fotos y adjuntos de una WO, de Next al Node (plans/plan-wo-v0-e1-lista §7.5, D-K, §16 M6), con el molde de los
 * adjuntos de Expenses. Cada pedido:
 *
 * 1. le pregunta al Nest (`GET api/srs/work-orders/:id/files-access`, con la sesión) si esa WO es del usuario; si no
 *    responde 200, devuelve ese estado **sin llamar al Node**;
 * 2. le pide al Node lo mismo que legacy (la lista, o un archivo de la lista);
 * 3. para un archivo, valida el nombre contra la lista que devolvió el Node: nunca arma una ruta con un nombre que no
 *    esté ahí;
 * 4. responde con encabezados seguros y `Cache-Control: private, no-store`.
 *
 * Solo se lee: desde la lista no se sube ni se borra nada. Al Node viaja la credencial de la sesión: comprueba que la WO
 * sea de quien pide (plans/plan-bug-node-sin-login).
 */

const NO_STORE = 'private, no-store'

interface FilesAccess {
  idCar: number
  env: WoFilesEnv
  token: string
}

const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': NO_STORE } })

/** Pedido al Node con tiempo máximo hasta los encabezados; la bajada del archivo no se corta. */
export function fetchNodeWoFiles(path: string, token: string): Promise<Response> {
  return fetchWithHeadersTimeout(
    `${getSrsNodeApiBaseUrl()}${path}`,
    { method: 'GET', cache: 'no-store', headers: { Authorization: token } },
    NODE_WO_FILES_TIMEOUT_MS,
  )
}

/** Paso 1: la sesión y el permiso sobre la WO. Devuelve la respuesta de error ya armada, o el auto y el ambiente. */
async function filesAccess(idInvoiceRaw: string): Promise<{ error: NextResponse } | { idInvoice: number; access: FilesAccess }> {
  const session = await getSrsSession()
  if (!session) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (!/^[1-9]\d{0,15}$/.test(idInvoiceRaw)) return { error: notFound() }
  const idInvoice = Number(idInvoiceRaw)

  const check = await fetchBackend(`api/srs/work-orders/${idInvoice}/files-access`, session.token, {
    method: 'GET',
    headers: nestSessionHeaders(session),
  })
  if (check.status !== 200) {
    // El estado del Nest tal cual (401, 403…), sin su cuerpo: no dice si la WO existe.
    const status = check.status >= 400 && check.status <= 599 ? check.status : 502
    return { error: NextResponse.json({ error: 'Not allowed' }, { status, headers: { 'Cache-Control': NO_STORE } }) }
  }
  const data = (await check.json().catch(() => null)) as { idCar?: unknown; env?: unknown } | null
  const idCar = Number(data?.idCar)
  if (!Number.isInteger(idCar) || idCar <= 0 || (data?.env !== 'production' && data?.env !== 'test')) {
    return { error: NextResponse.json({ error: 'Unexpected response' }, { status: 502, headers: { 'Cache-Control': NO_STORE } }) }
  }
  return { idInvoice, access: { idCar, env: data.env, token: session.token } }
}

/** Paso 2: los nombres que tiene el Node para esa WO. `null` si el Node no contestó bien. */
async function nodeFileNames(kind: WoFileKind, idInvoice: number, access: FilesAccess): Promise<string[] | null> {
  const upstream = await fetchNodeWoFiles(nodeWoFilesListPath(kind, access.idCar, idInvoice, access.env), access.token)
  // Sin carpeta para esa WO: no hay archivos.
  if (upstream.status === 404) return []
  if (!upstream.ok) return null
  return woFileNames(await upstream.json().catch(() => []))
}

/** `GET /api/work-order-files/:idInvoice/(photos|attachments)` → `{ files: string[] }`. */
export async function woFilesListResponse(kind: WoFileKind, idInvoiceRaw: string): Promise<NextResponse> {
  try {
    const auth = await filesAccess(idInvoiceRaw)
    if ('error' in auth) return auth.error
    const files = await nodeFileNames(kind, auth.idInvoice, auth.access)
    if (!files) return NextResponse.json({ error: 'Files' }, { status: 502, headers: { 'Cache-Control': NO_STORE } })
    return NextResponse.json({ files }, { headers: { 'Cache-Control': NO_STORE } })
  } catch (err) {
    return upstreamErrorResponse(err)
  }
}

/** Al servir: las imágenes (JPG, JPEG, PNG, GIF) a la vista; lo demás se descarga, encerrado. Siempre `nosniff`. */
export function servedWoFileHeaders(name: string): Record<string, string> {
  const image = woFileImageType(name)
  const encoded = encodeURIComponent(name)
  const common = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': NO_STORE }
  if (image) return { ...common, 'Content-Type': image, 'Content-Disposition': `inline; filename*=UTF-8''${encoded}` }
  return {
    ...common,
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encoded}`,
    'Content-Security-Policy': 'sandbox',
  }
}

/** `GET /api/work-order-files/:idInvoice/(photos|attachments)/:filename` → el archivo. */
export async function woFileResponse(kind: WoFileKind, idInvoiceRaw: string, filenameRaw: string): Promise<NextResponse> {
  let upstream: Response
  let name: string
  try {
    const auth = await filesAccess(idInvoiceRaw)
    if ('error' in auth) return auth.error
    try {
      name = decodeURIComponent(filenameRaw)
    } catch {
      return notFound()
    }
    if (!isSafeWoFileName(name)) return notFound()
    const files = await nodeFileNames(kind, auth.idInvoice, auth.access)
    if (!files) return NextResponse.json({ error: 'Files' }, { status: 502, headers: { 'Cache-Control': NO_STORE } })
    // El nombre tiene que ser uno de los que listó el Node: si no, 404 sin pedir el archivo.
    if (!files.includes(name)) return notFound()
    upstream = await fetchNodeWoFiles(nodeWoFilePath(kind, auth.access.idCar, auth.idInvoice, name, auth.access.env), auth.access.token)
  } catch (err) {
    return upstreamErrorResponse(err)
  }
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json({ error: 'Not found' }, { status: upstream.status === 404 ? 404 : 502, headers: { 'Cache-Control': NO_STORE } })
  }
  const out = new Headers(servedWoFileHeaders(name))
  const length = upstream.headers.get('content-length')
  if (length) out.set('Content-Length', length)
  return new NextResponse(upstream.body, { status: 200, headers: out })
}
