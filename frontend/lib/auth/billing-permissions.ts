/** Legacy ROL_ACCION ids — billing invoice row actions. */
export const ROL_ACCION_INVOICE_REMOVE_WO = 17
export const ROL_ACCION_INVOICE_DELETE = 18
export const ROL_ACCION_INVOICE_PRINT = 19
/** Invoices > Reactivate Invoice (migration 053). Mismo número en `backend/src/srs/auth/srs-permission.repository.ts`. */
export const ROL_ACCION_INVOICE_REACTIVATE = 157
export const ROL_ACCION_INVOICE_SEND_EMAIL = 20
export const ROL_ACCION_INVOICE_EDIT_PO_RO = 64
/** «District > Show Filter»: the districts filter of Invoices and Work Orders (legacy districtManager). */
export const ROL_ACCION_BILLING_DISTRICT = 69
/**
 * Reconciliation > Edit/Delete Reconciliation (legacy `app.binvoice_modal_recon.js:236`). Mismo número en
 * `backend/src/srs/auth/srs-permission.repository.ts`. El Nest lo revisa en cada pedido (plans/plan-reconciliations-v0,
 * D17); acá solo decide qué botones se ven.
 */
export const ROL_ACCION_RECONCILIATION_EDIT_DELETE = 31

export function canDeleteInvoice(
  hasPermission: (id: number) => boolean,
  isSystemAdmin?: boolean,
): boolean {
  return Boolean(isSystemAdmin) || hasPermission(ROL_ACCION_INVOICE_DELETE)
}

/** Volver a activar una invoice eliminada. El Nest lo revisa en cada pedido. */
export function canReactivateInvoice(
  hasPermission: (id: number) => boolean,
  isSystemAdmin?: boolean,
): boolean {
  return Boolean(isSystemAdmin) || hasPermission(ROL_ACCION_INVOICE_REACTIVATE)
}

export function canFilterDistrict(
  hasPermission: (id: number) => boolean,
  isSystemAdmin?: boolean,
): boolean {
  return Boolean(isSystemAdmin) || hasPermission(ROL_ACCION_BILLING_DISTRICT)
}

export function canRemoveWoFromInvoice(
  hasPermission: (id: number) => boolean,
  isSystemAdmin?: boolean,
): boolean {
  return Boolean(isSystemAdmin) || hasPermission(ROL_ACCION_INVOICE_REMOVE_WO)
}

export function canEditInvoicePoRo(
  hasPermission: (id: number) => boolean,
  isSystemAdmin?: boolean,
): boolean {
  return Boolean(isSystemAdmin) || hasPermission(ROL_ACCION_INVOICE_EDIT_PO_RO)
}

export function canPrintInvoice(
  hasPermission: (id: number) => boolean,
  isSystemAdmin?: boolean,
): boolean {
  return Boolean(isSystemAdmin) || hasPermission(ROL_ACCION_INVOICE_PRINT)
}

export function canSendInvoiceEmail(
  hasPermission: (id: number) => boolean,
  isSystemAdmin?: boolean,
): boolean {
  return Boolean(isSystemAdmin) || hasPermission(ROL_ACCION_INVOICE_SEND_EMAIL)
}
