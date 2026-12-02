import { linePaidExistsSql, wholePaidExistsSql } from './billing-paid-sql'

/**
 * El SQL de Billing › Reconciliations (plans/plan-reconciliations-v0, T4). Fragmentos que usan la lectura, la
 * revalidación de la conciliación y sus tests: cada regla en un solo lugar.
 */

/** `INVOICE_STATEMENT.statement_type`: 1 individual, 2-4 de WO, 5 TTK, 6 Generic (`InvoiceStatement.php:113`). */
export const STATEMENT_TYPE_TTK = 5
export const STATEMENT_TYPE_GENERIC = 6
export const WO_STATEMENT_TYPES_SQL = '(1,2,3,4)'

/**
 * Importe de una línea del cheque (D18): la línea de WO a `price × IFNULL(qty, 1)`, como la tabla del cheque de legacy
 * (`BillingDao.php:292`); la línea libre de una Generic a `amount × IFNULL(generic_qty, 1)` (migration 008: cantidad 0
 * vale 0); la ponchada a su `amount`. Una WO eliminada o una invoice borrada valen 0, como `GET_TOTAL_BY_BILLING`.
 *
 * Alias que espera: `lr` (`INVOICE_STATEMENT_INV_REL`), `ls` (la invoice de la línea), `li` (la WO, `estado = 1`),
 * `lisr` (`INVOICE_SERVICE_REL`) y `ltew` (`TTK_EMPLOYEE_WORK`).
 */
export const LINE_AMOUNT_SQL = `(CASE
    WHEN lr.id_employee_work IS NOT NULL THEN (CASE WHEN ltew.id IS NOT NULL THEN IFNULL(lr.amount, 0) ELSE 0 END)
    WHEN ls.statement_type = ${STATEMENT_TYPE_GENERIC}
      THEN (CASE WHEN ls.estado = 1 THEN IFNULL(lr.amount, 0) * IFNULL(lr.generic_qty, 1) ELSE 0 END)
    ELSE (CASE WHEN li.id IS NOT NULL AND ls.estado = 1 THEN lisr.price * IFNULL(lisr.qty, 1) ELSE 0 END)
  END)`

/** Los joins de una línea para `LINE_AMOUNT_SQL`, a partir de `<rel>` (el id de `INVOICE_STATEMENT_INV_REL`). */
export function lineJoinsSql(rel: string): string {
  return `
    JOIN INVOICE_STATEMENT_INV_REL lr ON lr.id = ${rel}
    JOIN INVOICE_STATEMENT ls ON ls.id = lr.id_statement
    LEFT JOIN INVOICE li ON li.id = lr.id_invoice AND li.estado = 1
    LEFT JOIN INVOICE_SERVICE_REL lisr ON lisr.id_invoice = li.id AND lisr.id_service_invoice = lr.id_invoice_service
    LEFT JOIN TTK_EMPLOYEE_WORK ltew ON ltew.id = lr.id_employee_work`
}

/** Total de la invoice entera `<s>` (alias de `INVOICE_STATEMENT`), como legacy (`BillingDao.php:292`). */
export function wholeTotalSql(s: string): string {
  return `GET_TOTAL_BY_STATEMENT(${s}.id, ${s}.discount, NULL, ${s}.discount_type, NULL)`
}

/**
 * La invoice `<s>` no vale $0.00 (switch «Hide $0 invoices» de Open invoices): el mismo total que muestra la columna
 * Total de la fila (`wholeTotalSql`), con el descuento, como el filtro de legacy (`InvoiceStatementHelperDao.php:138-140`).
 */
export function totalNotZeroSql(s: string): string {
  return `${wholeTotalSql(s)} <> 0`
}

/**
 * Lo aplicado de un cheque (D10 y D18): cada invoice entera y cada línea **una sola vez** (como `getAmountAddedSql`,
 * que resta las repetidas; desde la 037 la base no las deja entrar), la invoice entera con su total y la línea con
 * `LINE_AMOUNT_SQL`. `<billing>` es la expresión del id del cheque. Lo usan la lista, las tarjetas, el pie del modal y
 * la confirmación de Complete: el mismo número en todos lados.
 */
export function appliedTotalSql(billing: string): string {
  return `(
    (SELECT IFNULL(SUM(${wholeTotalSql('aws')}), 0)
       FROM BILLING_WO_REL awb
       JOIN INVOICE_STATEMENT aws ON aws.id = awb.id_statement AND aws.estado = 1
      WHERE awb.id_billing = ${billing}
        AND NOT EXISTS (SELECT 1 FROM BILLING_WO_REL ad
                         WHERE ad.id_billing = awb.id_billing AND ad.id_statement = awb.id_statement AND ad.id < awb.id))
  + (SELECT IFNULL(SUM(${LINE_AMOUNT_SQL}), 0)
       FROM BILLING_WO_REL alb
       ${lineJoinsSql('alb.id_statement_inv_rel')}
      WHERE alb.id_billing = ${billing}
        AND NOT EXISTS (SELECT 1 FROM BILLING_WO_REL ad
                         WHERE ad.id_billing = alb.id_billing AND ad.id_statement_inv_rel = alb.id_statement_inv_rel
                           AND ad.id < alb.id))
  )`
}

/** Un cheque que la pantalla puede ver o tocar: de la empresa, activo y total (no parcial, D19). */
export const CHECK_VISIBLE_SQL = 'b.estado = 1 AND b.is_partial = 0'

/**
 * La invoice `s` no está pagada entera (D21, §7.9): con la tabla de estado (`PAY_STATUS_READERS_ENABLED`), estado ≠ 1
 * —si a la invoice todavía le falta la fila, la función, que da exacto (§7.6)—; sin la tabla, `IS_STATEMENT_BILLED = 0`,
 * que es lo mismo. Con la tabla hace falta el `LEFT JOIN … ps` de `payStatusJoinSql`.
 */
export function notFullyPaidSql(readersEnabled: boolean): string {
  return readersEnabled
    ? 'COALESCE(ps.payment_status, GET_STATEMENT_PAYMENT_STATUS(s.id)) <> 1'
    : 'IS_STATEMENT_BILLED(s.id) = 0'
}

export function payStatusJoinSql(readersEnabled: boolean): string {
  return readersEnabled ? 'LEFT JOIN INVOICE_STATEMENT_PAY_STATUS ps ON ps.id_statement = s.id' : ''
}

/**
 * Una partida de la invoice `s` que se puede conciliar (D21): la misma regla que la rama «sin cobrar» del listado de
 * legacy (`GET_STATEMENT_ROW_AMOUNTS(…, 1, …)` con `lines > 0`, migration 006), escrita con joins para no correr la
 * función por fila: línea que no es solo de timecard; de WO viva, ponchada activa o línea libre de Generic; sin cobro
 * activo por línea; y, si es de WO, que la misma WO + servicio no esté en una invoice activa anterior. Alias de la
 * línea: `r`, de la WO: `i`. `<extra>` agrega condiciones sobre la línea (el filtro de WO de la pantalla).
 */
export function openLineConditionsSql(extra = ''): string {
  return `r.id_statement = s.id AND IFNULL(r.only_timecard, 0) = 0
      AND ((s.statement_type IN ${WO_STATEMENT_TYPES_SQL} AND isr.id IS NOT NULL)
        OR (s.statement_type = ${STATEMENT_TYPE_TTK} AND tew.id IS NOT NULL)
        OR (s.statement_type = ${STATEMENT_TYPE_GENERIC} AND (r.id_employee_work IS NULL OR tew.id IS NOT NULL)))
      AND NOT ${linePaidExistsSql('r.id', 's.id_dealer_provider')}
      AND (s.statement_type NOT IN ${WO_STATEMENT_TYPES_SQL} OR NOT EXISTS (
          SELECT 1 FROM INVOICE_STATEMENT_INV_REL earlier
            JOIN INVOICE_STATEMENT es ON es.id = earlier.id_statement AND es.estado = 1
             AND es.id_dealer_provider = s.id_dealer_provider
           WHERE earlier.id_invoice = r.id_invoice AND earlier.id_invoice_service = r.id_invoice_service
             AND earlier.id_statement < r.id_statement AND IFNULL(earlier.only_timecard, 0) = 0))
      ${extra}`
}

/** Los joins de una línea `r` para `openLineConditionsSql`. */
export const OPEN_LINE_JOINS_SQL = `
    LEFT JOIN INVOICE i ON i.id = r.id_invoice AND i.estado = 1 AND i.id_dealer_provider = s.id_dealer_provider
    LEFT JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id AND isr.id_service_invoice = r.id_invoice_service
    LEFT JOIN TTK_EMPLOYEE_WORK tew ON tew.id = r.id_employee_work AND tew.estado = 1
     AND tew.id_dealer_provider = s.id_dealer_provider
    LEFT JOIN CAR c ON c.id = i.id_car`

/**
 * P10 por invoice (D19): una TTK, o una Generic con al menos una ponchada facturable (con importe), se concilia
 * **siempre entera**, nunca por línea.
 */
export function wholeOnlySql(s: string): string {
  return `(${s}.statement_type = ${STATEMENT_TYPE_TTK} OR (${s}.statement_type = ${STATEMENT_TYPE_GENERIC} AND EXISTS (
      SELECT 1 FROM INVOICE_STATEMENT_INV_REL wr
       WHERE wr.id_statement = ${s}.id AND wr.id_employee_work IS NOT NULL AND IFNULL(wr.amount, 0) > 0)))`
}

/** La invoice `s` tiene alguna línea cobrada en un cheque activo de su empresa (la casilla de la invoice se apaga). */
export function hasPaidLinesSql(s: string): string {
  return `EXISTS (SELECT 1 FROM INVOICE_STATEMENT_INV_REL pr
                   JOIN BILLING_WO_REL pbw ON pbw.id_statement_inv_rel = pr.id
                   JOIN BILLING pb ON pb.id = pbw.id_billing AND pb.estado = 1
                    AND pb.id_dealer_provider = ${s}.id_dealer_provider
                  WHERE pr.id_statement = ${s}.id)`
}

export { linePaidExistsSql, wholePaidExistsSql }

/** Un texto para `LIKE`: escapa `%`, `_` y `\`, y lo envuelve en `%…%`. */
export function likeContains(value: string): string {
  return `%${value.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}
