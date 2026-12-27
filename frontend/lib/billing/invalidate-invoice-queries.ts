import type { QueryClient } from '@tanstack/react-query'

/**
 * Lo que cambia cuando una invoice aparece, se elimina o se reactiva: Invoices (lista, totales, detalle y Log), WO to be
 * Billed, «Add TTK», las listas de Reconciliations y los reportes (sus claves empiezan con `srs-kpi` o `srs-report`). Una sola
 * lista para generar, eliminar y reactivar (plans/plan-reactivar-invoice, §2.5).
 */
export const INVOICE_CHANGE_QUERY_KEYS = [
  'srs-invoices',
  'srs-invoices-summary',
  'srs-invoices-outstanding',
  'srs-invoice-detail',
  'invoice-statement-log',
  'srs-wo-to-be-billed',
  'srs-wo-to-be-billed-summary',
  'srs-wo-to-be-billed-config',
  'generic-ttk-employees',
  'srs-reconciliation-open-invoices',
  'srs-reconciliation-lines',
  'srs-kpi',
  'srs-report',
] as const

export function invalidateAfterInvoiceChange(queryClient: QueryClient): void {
  for (const key of INVOICE_CHANGE_QUERY_KEYS) {
    void queryClient.invalidateQueries({ queryKey: [key] })
  }
}
