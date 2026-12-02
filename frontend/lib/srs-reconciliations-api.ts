import { requestNestJson } from '@/lib/srs-nest-client'

/**
 * Billing › Reconciliations (plans/plan-reconciliations-v0, T9 y T10): los pedidos al Nest por el proxy
 * `/api/srs-kpis/[...path]`. La lista y las tarjetas mandan **el mismo filtro** (`buildReconciliationFilterRequest`);
 * el contrato con el DTO lo controlan `shared/reconciliation-filter-contract.json` y su spec del backend.
 */

const BASE = '/api/srs-kpis/billing/reconciliations'

/** Tope de ítems por pedido (D5): el Nest rechaza más; la pantalla avisa antes (R12 del molde). */
export const RECON_ITEMS_MAX = 2000

export type ReconciliationStatusFilter = '' | '0' | '1'

export interface ReconciliationFilterInput {
  idDealer: number
  dateFrom: string | null
  dateTo: string | null
  checkNumber: string
  amount: string
  total: string
  status: ReconciliationStatusFilter
  notes: string
}

export type ReconciliationFilterRequest = Record<string, string | number>

/** El pedido de la lista y las tarjetas: solo lo que tiene valor, con los números como números. */
export function buildReconciliationFilterRequest(input: ReconciliationFilterInput): ReconciliationFilterRequest {
  const out: ReconciliationFilterRequest = { idDealer: input.idDealer }
  if (input.dateFrom && input.dateTo) {
    out.dateFrom = input.dateFrom
    out.dateTo = input.dateTo
  }
  const checkNumber = input.checkNumber.trim()
  if (checkNumber) out.checkNumber = checkNumber
  for (const key of ['amount', 'total'] as const) {
    const v = input[key].trim()
    if (v && Number.isFinite(Number(v))) out[key] = Number(v)
  }
  if (input.status !== '') out.status = input.status
  const notes = input.notes.trim()
  if (notes) out.notes = notes
  return out
}

export function reconciliationQueryString(request: Record<string, string | number | string[] | undefined>): string {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(request)) {
    if (value === undefined || value === '') continue
    if (Array.isArray(value)) {
      if (value.length) qs.set(key, value.join(','))
    } else qs.set(key, String(value))
  }
  return qs.toString()
}

export interface ReconciliationRow {
  id: number
  idDealer: number
  dealer: string
  checkNumber: string | null
  checkDate: string
  amount: number
  total: number
  balance: number
  /** 0 Pending, 1 Reconciled. */
  status: number
  notes: string | null
  idAuthor: number
  author: string
  createdOn: string
  canEdit: boolean
  canDelete: boolean
}

export interface ReconciliationDetail extends ReconciliationRow {
  items: number
}

export interface ReconciliationListResponse {
  results: ReconciliationRow[]
  page: number
  pageSize: number
  hasMore: boolean
}

export interface ReconciliationSummary {
  checks: number
  pending: number
  withBalance: number
  amount: number
  total: number
  balance: number
}

export interface ReconciliationConfig {
  canEditAny: boolean
  canCreate: boolean
  payStatusReaders: boolean
}

export interface ReconciliationItem {
  id: number
  kind: 'invoice' | 'line'
  idStatement: number
  idStatementInvRel: number | null
  invoiceNumber: string
  statementType: number
  woNumber: string | null
  dateFrom: string | null
  dateTo: string | null
  services: string | null
  subtotal: number
  discount: number | null
  total: number
  nroBilled: number
  /** De un dealer fuera del alcance del usuario (cheque viejo): sin número ni detalle, y no se puede quitar. */
  outOfScope?: boolean
}

export interface ReconciliationItemsResponse {
  results: ReconciliationItem[]
  page: number
  pageSize: number
  hasMore: boolean
  count: number
  total: number
}

export interface OpenInvoiceRow {
  idStatement: number
  invoiceNumber: string
  statementType: number
  dateFrom: string | null
  dateTo: string | null
  total: number
  alreadyPaid: number
  open: number
  hasPaidLines: boolean
  wholeOnly: boolean
  linesOnly: boolean
  /** Lo que el cheque abierto ya tiene de esta invoice: entera, algunas líneas o nada. */
  inThisCheck: 'whole' | 'lines' | null
  /** La fila del cheque con la invoice entera: destildarla la quita. */
  idBillingWoRel: number | null
}

export interface OpenInvoicesResponse {
  results: OpenInvoiceRow[]
  page: number
  pageSize: number
  hasMore: boolean
  count: number
  missingWos: string[]
}

export interface OpenInvoiceLine {
  idStatementInvRel: number
  woNumber: string | null
  vin: string | null
  stockNumber: string | null
  department: string | null
  service: string | null
  amount: number
  state: 'open' | 'this_check' | 'other_check'
  checkNumber: string | null
  idBillingWoRel: number | null
}

export interface OpenInvoiceLinesResponse {
  idStatement: number
  results: OpenInvoiceLine[]
}

/** Los datos del cheque, como los manda el form (Start y Save check). */
export interface CheckFieldsRequest {
  checkNumber: string
  checkDate: string
  amount: number | null
  notes: string | null
}

export type CheckItemRef = { idStatement: number } | { idStatementInvRel: number }

export interface DeletedCheck {
  id: number
  checkNumber: string | null
  items: number
}

// ------------------------------------------------------------------ lectura

export function fetchReconciliationList(request: ReconciliationFilterRequest, page: number, pageSize: number): Promise<ReconciliationListResponse> {
  return requestNestJson(`${BASE}?${reconciliationQueryString({ ...request, page, pageSize })}`, { method: 'GET' }, 'Failed to load the checks')
}

export function fetchReconciliationSummary(request: ReconciliationFilterRequest): Promise<ReconciliationSummary> {
  return requestNestJson(`${BASE}/summary?${reconciliationQueryString(request)}`, { method: 'GET' }, 'Failed to load the totals')
}

export function fetchReconciliationConfig(): Promise<ReconciliationConfig> {
  return requestNestJson(`${BASE}/config`, { method: 'GET' }, 'Failed to load the permissions')
}

export function fetchReconciliation(id: number): Promise<ReconciliationDetail> {
  return requestNestJson(`${BASE}/${id}`, { method: 'GET' }, 'Failed to load the check')
}

export function fetchReconciliationItems(id: number, page: number, pageSize: number): Promise<ReconciliationItemsResponse> {
  return requestNestJson(`${BASE}/${id}/items?${reconciliationQueryString({ page, pageSize })}`, { method: 'GET' }, 'Failed to load the check')
}

export type OpenInvoicesParams = {
  idDealer: number
  /** El cheque cargado (lo que ya tiene sigue en la lista, tildado); `null` sin cheque. */
  idBilling: number | null
  q: string
  wos: string[]
  /** El rango de la barra de arriba (plan v7). */
  dateFrom: string | null
  dateTo: string | null
  /**
   * Incluir las invoices con Total $0.00: el switch «Hide $0 invoices» apagado, o trabado al buscar (plan
   * ocultar-invoices-en-cero). Solo viaja en `true`; sin el parámetro el backend las oculta.
   */
  includeZero: boolean
}

export function fetchOpenInvoices(params: OpenInvoicesParams, page: number, pageSize: number): Promise<OpenInvoicesResponse> {
  const qs = reconciliationQueryString({
    idDealer: params.idDealer,
    idBilling: params.idBilling ?? undefined,
    dateFrom: params.dateFrom ?? undefined,
    dateTo: params.dateTo ?? undefined,
    q: params.q.trim(),
    wos: params.wos,
    includeZero: params.includeZero ? 1 : undefined,
    page,
    pageSize,
  })
  return requestNestJson(`${BASE}/open-invoices?${qs}`, { method: 'GET' }, 'Failed to load the open invoices')
}

export function fetchOpenInvoiceLines(
  idStatement: number,
  params: { idDealer: number; idBilling: number | null; q: string; wos: string[] },
): Promise<OpenInvoiceLinesResponse> {
  const qs = reconciliationQueryString({
    idDealer: params.idDealer,
    idBilling: params.idBilling ?? undefined,
    q: params.q.trim(),
    wos: params.wos,
  })
  return requestNestJson(`${BASE}/open-invoices/${idStatement}/lines?${qs}`, { method: 'GET' }, 'Failed to load the lines')
}

// ------------------------------------------------------------------ escritura (cada pedido, una transacción)

export function startReconciliation(idDealer: number, fields: CheckFieldsRequest): Promise<ReconciliationDetail> {
  return requestNestJson(BASE, { method: 'POST', body: JSON.stringify({ idDealer, ...fields }) }, 'Failed to start the check')
}

export function saveReconciliation(id: number, fields: CheckFieldsRequest): Promise<ReconciliationDetail> {
  return requestNestJson(`${BASE}/${id}`, { method: 'PUT', body: JSON.stringify(fields) }, 'Failed to save the check')
}

export function changeReconciliationItems(
  id: number,
  change: { add?: CheckItemRef[]; remove?: number[] },
): Promise<ReconciliationDetail> {
  return requestNestJson(`${BASE}/${id}/items`, { method: 'POST', body: JSON.stringify(change) }, 'Failed to save')
}

export function completeReconciliation(id: number, seen: { amount: number; total: number }): Promise<ReconciliationDetail> {
  return requestNestJson(`${BASE}/${id}/complete`, { method: 'POST', body: JSON.stringify(seen) }, 'Failed to complete the check')
}

export function deleteReconciliation(id: number): Promise<DeletedCheck> {
  return requestNestJson(`${BASE}/${id}/delete`, { method: 'POST', body: '{}' }, 'Failed to delete the check')
}
