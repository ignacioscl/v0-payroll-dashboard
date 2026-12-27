import { NextRequest, NextResponse } from 'next/server'

import {
  authorizeAttachmentAccess,
  denyAttachmentUpload,
  fetchNodeTickets,
  logAttachmentUpload,
  nodeTicketsUrl,
} from '@/lib/expense-attachments-server'
import { checkAttachmentUpload, maxTransportBytes, readBodyWithLimit, tooBigMessage } from '@/lib/attachments/validate'
import { EXPENSE_ATTACHMENT_RULES } from '@/lib/expense-attachments'
import { upstreamErrorResponse } from '@/lib/upstream-error'

type RouteContext = { params: Promise<{ idDealer: string; idExpense: string }> }

/** El Node lista nombres; se normaliza a `{ files: string[] }` acepte lo que acepte su forma. */
function normalizeFileList(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? ((raw as { files?: unknown; data?: unknown; results?: unknown }).files ??
        (raw as { data?: unknown }).data ??
        (raw as { results?: unknown }).results ??
        [])
      : []
  if (!Array.isArray(list)) return []
  return list
    .map((item) => {
      if (typeof item === 'string') return item
      if (item && typeof item === 'object') {
        const o = item as { name?: unknown; filename?: unknown; Key?: unknown; key?: unknown }
        const v = o.name ?? o.filename ?? o.Key ?? o.key
        return typeof v === 'string' ? v : ''
      }
      return ''
    })
    .map((name) => name.split('/').pop() ?? '')
    .filter((name) => name.length > 0)
}

/** GET: lista de adjuntos del gasto. */
export async function GET(_request: NextRequest, context: RouteContext) {
  const { idDealer, idExpense } = await context.params
  let upstream: Response
  try {
    const auth = await authorizeAttachmentAccess(idDealer, idExpense)
    if ('error' in auth) return auth.error
    upstream = await fetchNodeTickets(nodeTicketsUrl(auth.idDealer, auth.idExpense), {
      method: 'GET',
      headers: { Authorization: auth.session.token },
    })
  } catch (err) {
    return upstreamErrorResponse(err)
  }
  if (upstream.status === 404) return NextResponse.json({ files: [] })
  if (!upstream.ok) {
    return NextResponse.json({ error: `Attachments (${upstream.status})` }, { status: 502 })
  }
  let raw: unknown = []
  try {
    raw = await upstream.json()
  } catch {
    raw = []
  }
  return NextResponse.json({ files: normalizeFileList(raw) })
}

/** El Node responde `{ filename }` al subir; se acepta también `name` por si cambia la forma. */
function uploadedFilename(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as { filename?: unknown; name?: unknown }
  const v = o.filename ?? o.name
  if (typeof v !== 'string' || !v.trim()) return null
  return v.split('/').pop() ?? null
}

/**
 * POST: sube un adjunto. JSON `{ img }` (data URL JPEG) o multipart `file` (PDF), tal como lo manda
 * el navegador; el cuerpo se reenvía sin tocar. Con un 200 del Node se deja el registro en el log
 * del gasto por el Nest (`POST /api/srs/expenses/:id/attachment-log { filename }`, de ahí sale
 * `hasAttachment`). Si el Nest falla, la subida igual está hecha: se responde 200 con
 * `logged: false` y el front avisa sin bloquear.
 */
export async function POST(request: NextRequest, context: RouteContext) {
  const { idDealer, idExpense } = await context.params
  let auth: Awaited<ReturnType<typeof authorizeAttachmentAccess>>
  let upstream: Response
  try {
    auth = await authorizeAttachmentAccess(idDealer, idExpense)
    if ('error' in auth) return auth.error
    const denied = await denyAttachmentUpload(auth.session, auth.idExpense)
    if (denied) return denied

    // Tope del transporte (aunque no venga Content-Length), después el archivo real y su tipo (3.14).
    const contentType = request.headers.get('content-type') ?? 'application/json'
    const read = await readBodyWithLimit(request, maxTransportBytes(EXPENSE_ATTACHMENT_RULES))
    if (!read.ok) return NextResponse.json({ error: tooBigMessage(EXPENSE_ATTACHMENT_RULES) }, { status: 413 })
    const check = await checkAttachmentUpload(contentType, read.bytes, EXPENSE_ATTACHMENT_RULES)
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status })
    const body = read.bytes
    upstream = await fetchNodeTickets(nodeTicketsUrl(auth.idDealer, auth.idExpense), {
      method: 'POST',
      headers: { 'Content-Type': contentType, Authorization: auth.session.token },
      body,
    })
  } catch (err) {
    return upstreamErrorResponse(err)
  }
  const text = await upstream.text()
  if (!upstream.ok) {
    return new NextResponse(text || '{}', {
      status: upstream.status,
      headers: { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json' },
    })
  }

  let raw: unknown = {}
  try {
    raw = text ? JSON.parse(text) : {}
  } catch {
    raw = {}
  }
  const filename = uploadedFilename(raw)
  // Sin nombre no hay qué registrar: cuenta como log fallido (la subida sí está hecha).
  const logged = filename ? await logAttachmentUpload(auth.session, auth.idExpense, filename) : false
  const out = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  return NextResponse.json({ ...out, filename, logged })
}
