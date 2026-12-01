import { sqlMarks, type SqlRunner } from '../shared/mysql-result'

/**
 * El candado de las invoices que toca una escritura de cobros (plans/plan-reconciliations-v0, D2 candado 3 y §7.4):
 * sus filas de `INVOICE_STATEMENT`, **por id ascendente**, `FOR UPDATE`. Lo toman la conciliación (después del dealer y
 * del cheque) y el job del estado de pago (primera sentencia de cada tanda), así que los dos se ordenan y ninguno
 * publica un estado viejo encima de uno nuevo. Devuelve los ids que existen.
 */
export async function lockStatements(db: SqlRunner, ids: readonly number[]): Promise<number[]> {
  const unique = [...new Set(ids)].filter((id) => Number.isInteger(id) && id > 0).sort((a, b) => a - b)
  if (!unique.length) return []
  const rows: Array<{ id: unknown }> = await db.query(
    `SELECT id FROM INVOICE_STATEMENT WHERE id IN (${sqlMarks(unique)}) ORDER BY id FOR UPDATE`,
    unique,
  )
  return rows.map((r) => Number(r.id))
}
