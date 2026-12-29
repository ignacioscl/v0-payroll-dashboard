import { isSrsBusy, SrsBusyError } from '@/lib/srs-busy-error'
import type { InvoiceDistrictOption } from '@/lib/srs-invoices-api'

/**
 * Los pedidos de Work Orders al Nest (`/srs/work-orders/…`), por el proxy común. Cada uno revisa allá «Work Orders >
 * Module Access» y la empresa de la sesión (plans/plan-wo-v0-e0-preparacion, D7).
 */
export async function fetchWorkOrderDistricts(params: {
  search?: string
}): Promise<{ results: InvoiceDistrictOption[]; truncated: boolean }> {
  const q = params.search ? `?${new URLSearchParams({ search: params.search })}` : ''
  const res = await fetch(`/api/srs-kpis/work-orders/lookups/districts${q}`, { cache: 'no-store' })
  if (isSrsBusy(res)) throw new SrsBusyError()
  if (!res.ok) throw new Error(`Work order districts (${res.status})`)
  const data = (await res.json()) as { results?: InvoiceDistrictOption[]; truncated?: boolean }
  return { results: data.results ?? [], truncated: Boolean(data.truncated) }
}
