/**
 * Qué cuenta como cobrado: una fila de `BILLING_WO_REL` de un `BILLING` activo (`estado = 1`) de la empresa de la
 * invoice. **Un solo lugar** para la regla (plans/plan-reconciliations-v0, D11): la usan Invoices
 * (`invoice-list-sql.ts`), la lectura de Reconciliations y la revalidación de la conciliación.
 *
 * Las tres ramas del listado de Invoices (igual que legacy, `InvoiceStatementHelperDao.php:390-611`):
 *   1 = lo que falta cobrar (saldo), con `LEFT JOIN`;
 *   2 = cobro de la invoice entera (`bwr.id_statement`);
 *   3 = cobro por línea (`bwr.id_statement_inv_rel`).
 */
export type UnionKind = 1 | 2 | 3

export function billingJoinSql(kind: UnionKind): string {
  if (kind === 1) {
    return `
      LEFT JOIN BILLING_WO_REL bwr ON bwr.id_statement = s.id
      LEFT JOIN BILLING b ON b.id = bwr.id_billing AND b.estado = 1`
  }
  // El tenant es el PROVIDER, no el dealer. Un cheque puede estar emitido a nombre de otro
  // dealer del mismo provider (NPP20110 / billing 17305): legacy lo muestra igual porque sólo
  // pide `b.id = bwr.id_billing AND b.estado = 1` (InvoiceStatementHelperDao.php:715 y :791).
  // Con `b.id_dealer = s.id_dealer` esa invoice se caía de las tres ramas y desaparecía de v0.
  if (kind === 2) {
    return `
      INNER JOIN BILLING_WO_REL bwr ON bwr.id_statement = s.id
      INNER JOIN BILLING b ON b.id = bwr.id_billing AND b.estado = 1
        AND b.id_dealer_provider = s.id_dealer_provider`
  }
  return `
      INNER JOIN INVOICE_STATEMENT_INV_REL isir ON isir.id_statement = s.id
      INNER JOIN BILLING_WO_REL bwr ON bwr.id_statement_inv_rel = isir.id
      INNER JOIN BILLING b ON b.id = bwr.id_billing AND b.estado = 1
        AND b.id_dealer_provider = s.id_dealer_provider`
}

/**
 * La misma regla como condición: hay un cobro activo de la invoice `<statement>` entera (rama 2). `<statement>` es la
 * expresión SQL del id de la invoice y `<provider>` la de su empresa.
 */
export function wholePaidExistsSql(statement: string, provider: string): string {
  return `EXISTS (SELECT 1 FROM BILLING_WO_REL bwp
                    JOIN BILLING bp ON bp.id = bwp.id_billing AND bp.estado = 1 AND bp.id_dealer_provider = ${provider}
                   WHERE bwp.id_statement = ${statement})`
}

/** La misma regla para una línea (rama 3): hay un cobro activo de la línea `<line>` (`INVOICE_STATEMENT_INV_REL.id`). */
export function linePaidExistsSql(line: string, provider: string): string {
  return `EXISTS (SELECT 1 FROM BILLING_WO_REL bwl
                    JOIN BILLING bl ON bl.id = bwl.id_billing AND bl.estado = 1 AND bl.id_dealer_provider = ${provider}
                   WHERE bwl.id_statement_inv_rel = ${line})`
}
