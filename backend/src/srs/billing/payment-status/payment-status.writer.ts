import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { Transactional } from 'typeorm-transactional'

import { sqlMarks } from '../../shared/mysql-result'
import { lockStatements } from '../billing-statement-lock'

/** Invoices por sentencia al recalcular (el `IN` y el `INSERT … VALUES`). */
export const PAY_STATUS_CHUNK = 500

/**
 * Escribe `INVOICE_STATEMENT_PAY_STATUS` (migration 038, plans/plan-reconciliations-v0 §7). Conexión principal: dentro
 * de una transacción (`@Transactional()` del que llama) corre por la conexión de la transacción.
 */
@Injectable()
export class PaymentStatusWriter {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /**
   * Recalcula el estado de `ids` con `GET_STATEMENT_PAYMENT_STATUS` y lo escribe: `DELETE` + `INSERT` con los valores
   * ya calculados (idempotente; nunca `INSERT … SELECT`, que toma candados de lectura sobre las tablas fuente). **Las
   * filas de esas invoices ya tienen que estar bloqueadas** (`lockStatements`): lo hacen la conciliación (candado 3) y
   * `refreshBatchTx`. Devuelve cuántas escribió.
   */
  async recompute(ids: readonly number[]): Promise<number> {
    const unique = [...new Set(ids)].sort((a, b) => a - b)
    let written = 0
    for (let i = 0; i < unique.length; i += PAY_STATUS_CHUNK) {
      const chunk = unique.slice(i, i + PAY_STATUS_CHUNK)
      const rows: Array<{ id: unknown; st: unknown }> = await this.db.query(
        `SELECT id, GET_STATEMENT_PAYMENT_STATUS(id) AS st FROM INVOICE_STATEMENT WHERE id IN (${sqlMarks(chunk)})`,
        chunk,
      )
      await this.db.query(`DELETE FROM INVOICE_STATEMENT_PAY_STATUS WHERE id_statement IN (${sqlMarks(chunk)})`, chunk)
      if (!rows.length) continue
      const values: number[] = []
      for (const r of rows) values.push(Number(r.id), Number(r.st))
      await this.db.query(
        `INSERT INTO INVOICE_STATEMENT_PAY_STATUS (id_statement, payment_status) VALUES ${rows.map(() => '(?, ?)').join(', ')}`,
        values,
      )
      written += rows.length
    }
    return written
  }

  /**
   * Una tanda del job, en su propia transacción (§7.4): **primera sentencia, el candado** de las invoices (el mismo que
   * toma la conciliación); después el cálculo, así la foto se fija con el candado tomado y lee lo último confirmado; y
   * al final, por id exacto, las anotaciones que quedaron resueltas con esta tanda. Devuelve cuántas invoices escribió.
   */
  @Transactional()
  async refreshBatchTx(statementIds: readonly number[], doneAnnotationIds: readonly number[]): Promise<number> {
    const existing = await lockStatements(this.db, statementIds)
    const written = await this.recompute(existing)
    await this.deleteAnnotations(doneAnnotationIds)
    return written
  }

  /** Borra anotaciones por id exacto (nunca «hasta el id M»: una escritura con id menor puede confirmar tarde). */
  async deleteAnnotations(ids: readonly number[]): Promise<void> {
    for (let i = 0; i < ids.length; i += PAY_STATUS_CHUNK) {
      const chunk = ids.slice(i, i + PAY_STATUS_CHUNK)
      await this.db.query(`DELETE FROM PAY_STATUS_PENDING WHERE id IN (${sqlMarks(chunk)})`, chunk)
    }
  }
}
