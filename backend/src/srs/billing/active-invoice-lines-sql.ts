/**
 * «Ya está en una invoice activa»: la condición, escrita una sola vez para Nest (plans/plan-reactivar-invoice, §2.2). La usan
 * WO to be Billed (`WO_PENDING_LINE_JOIN`), «Add TTK» (`listTtkPunches`) y Reactivate invoice. Regla
 * `una-sola-invoice-activa`. PAREJA de `woServiceNotInvoicedSql` (srs-kpi-generic.ts), la de los KPIs.
 *
 * `line` es el alias de `INVOICE_STATEMENT_INV_REL`; los otros parámetros son expresiones SQL (una columna o `?`).
 */

/** El mismo servicio de la misma WO en una invoice activa. */
export function woServiceOnActiveInvoiceSql(line: string, idInvoice: string, idInvoiceService: string): string {
  return (
    `${line}.id_invoice = ${idInvoice}` +
    ` AND ${line}.id_invoice_service = ${idInvoiceService} AND IS_INVOICE_ACTIVE(${line}.id_statement) = 1`
  )
}

/** La misma ponchada en una invoice activa. */
export function punchOnActiveInvoiceSql(line: string, idEmployeeWork: string): string {
  return `${line}.id_employee_work = ${idEmployeeWork} AND IS_INVOICE_ACTIVE(${line}.id_statement) = 1`
}
