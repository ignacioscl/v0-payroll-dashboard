import type { NextRequest } from 'next/server'

import { woFilesListResponse } from '@/lib/work-order-files-server'

type RouteContext = { params: Promise<{ idInvoice: string }> }

/** GET: los nombres de los adjuntos de la WO (plans/plan-wo-v0-e1-lista §7.5). Solo se lee. */
export async function GET(_request: NextRequest, context: RouteContext) {
  const { idInvoice } = await context.params
  return woFilesListResponse('attachments', idInvoice)
}
