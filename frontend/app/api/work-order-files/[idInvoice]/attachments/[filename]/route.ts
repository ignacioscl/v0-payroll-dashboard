import type { NextRequest } from 'next/server'

import { woFileResponse } from '@/lib/work-order-files-server'

type RouteContext = { params: Promise<{ idInvoice: string; filename: string }> }

/** GET: un adjunto de la WO, si su nombre está en la lista del Node (plans/plan-wo-v0-e1-lista §7.5). Solo se lee. */
export async function GET(_request: NextRequest, context: RouteContext) {
  const { idInvoice, filename } = await context.params
  return woFileResponse('attachments', idInvoice, filename)
}
