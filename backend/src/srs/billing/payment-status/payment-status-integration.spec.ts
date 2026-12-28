/**
 * El estado de pago de cada invoice (plans/plan-reconciliations-v0, T14 y T15; migration 038) contra la copia local de PROD. **Escribe y deja todo como estaba:** lo que se puede deshacer
 * corre dentro de una transacción que se revierte; lo que necesita dos conexiones reales borra lo que crea al terminar,
 * borra las anotaciones que dejó y recalcula el estado de pago de lo que tocó.
 *
 * - Bajas (review 1, G2): quitar la única línea impaga de una invoice por el camino de legacy y sacar un servicio de una WO.
 * - Concurrencia: dos sesiones que graban a la vez sobre la misma invoice no se traban ni dan 1442.
 * - Orden (review 1, G3): una tanda del job mientras la conciliación cobra la misma invoice termina con el estado nuevo.
 * - Paridad (T15): «Open invoices» leída con la tabla da las mismas invoices que leída con las funciones (3 dealers).
 * - Mediciones (T15, §7.10): «Open invoices» del dealer más grande y el costo de los triggers al cargar 100 líneas.
 */
import 'dotenv/config'
import { ConfigModule } from '@nestjs/config'
import { Test, TestingModule } from '@nestjs/testing'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DataSource, QueryRunner } from 'typeorm'
import { addTransactionalDataSource, initializeTransactionalContext, runInTransaction } from 'typeorm-transactional'

import configuration from 'src/configuration'
import { dataSourceOptions } from 'src/typeorm.config'
import { SRS_CONNECTION, srsDataSourceOptions } from 'src/srs/srs.datasource'
import { ReconciliationRepository } from 'src/srs/billing/repository/reconciliation.repository'
import { SrsBillingModule } from 'src/srs/billing/srs-billing.module'
import { lockStatements } from '../billing-statement-lock'
import { payStatusJoinSql } from '../reconciliation-sql'
import { PaymentStatusModule } from './payment-status.module'
import { PaymentStatusRefreshJob, type PendingAnnotation } from './payment-status-refresh.job'
import { PaymentStatusWriter } from './payment-status.writer'
import { NO_MARK, localCopy } from 'src/testing/local-copy'

localCopy()

const PROV = 79
const DEALER = 664
/** Elegidas en el `beforeAll`, porque en PROD se terminan de cobrar: una a la que le falta cobrar una sola línea y una sin ningún cobro. */
let PARTIAL = 0
let PARTIAL_UNPAID_LINE = 0
let WO1 = 0 // dealer 664, by Services con dos líneas o más
const BIG_DEALER = 301 // el que más invoices abiertas tiene en la 79 (14.077)
const PARITY_DEALERS = [DEALER, 340, BIG_DEALER]

class Rollback extends Error {}

async function inRollback(fn: () => Promise<void>): Promise<void> {
  let failure: unknown
  try {
    await runInTransaction(async () => {
      try {
        await fn()
      } catch (e) {
        failure = e
      }
      throw new Rollback()
    })
  } catch (e) {
    if (!(e instanceof Rollback)) throw e
  }
  if (failure) throw failure
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('Estado de pago — triggers, job y lectores contra la copia local', () => {
  jest.setTimeout(600_000)
  let moduleRef: TestingModule
  let db: DataSource
  let other: DataSource
  let job: PaymentStatusRefreshJob
  let writer: PaymentStatusWriter
  let reads: ReconciliationRepository
  let maxPendingBefore = NO_MARK
  let maxBillingBefore = NO_MARK
  const touched = new Set<number>()
  /** El `beforeAll` terminó: las invoices elegidas tenían el estado de la función, y recalcularlo solo les cambia la fecha. */
  let ready = false

  /** Las anotaciones nuevas, leídas por la conexión de la prueba (dentro de la transacción si la hay). */
  const newAnnotations = async (): Promise<PendingAnnotation[]> => {
    const rows: Array<Record<string, unknown>> = await db.query(
      `SELECT id, id_statement, id_statement_inv_rel, id_billing, id_invoice, id_employee_work FROM PAY_STATUS_PENDING
        WHERE id > ? ORDER BY id`,
      [maxPendingBefore],
    )
    const n = (v: unknown) => (v == null ? null : Number(v))
    return rows.map((r) => ({
      id: Number(r.id),
      idStatement: n(r.id_statement),
      idStatementInvRel: n(r.id_statement_inv_rel),
      idBilling: n(r.id_billing),
      idInvoice: n(r.id_invoice),
      idEmployeeWork: n(r.id_employee_work),
    }))
  }

  const stored = async (id: number, runner: { query: DataSource['query'] } = db) => {
    const rows: Array<{ st: unknown; fn: unknown }> = await runner.query(
      `SELECT ps.payment_status AS st, GET_STATEMENT_PAYMENT_STATUS(s.id) AS fn FROM INVOICE_STATEMENT s
         LEFT JOIN INVOICE_STATEMENT_PAY_STATUS ps ON ps.id_statement = s.id WHERE s.id = ?`,
      [id],
    )
    return { stored: rows[0].st == null ? null : Number(rows[0].st), fn: Number(rows[0].fn) }
  }

  /** Un cheque de prueba por SQL (lo que hace legacy al dar de alta), por la conexión que se pase. */
  const insertCheck = async (runner: QueryRunner | DataSource) => {
    const res: { insertId: number } = await runner.query(
      `INSERT INTO BILLING (id_autor, id_dealer_provider, id_dealer, check_number, amount, fecha, workflow, is_partial, estado)
       VALUES (76, ?, ?, ?, 1, CURDATE(), 0, 0, 1)`,
      [PROV, DEALER, `9T14${Date.now() % 1_000_000}`],
    )
    return Number(res.insertId)
  }

  beforeAll(async () => {
    initializeTransactionalContext()
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ load: [configuration], isGlobal: true }),
        TypeOrmModule.forRootAsync({
          useFactory: () => dataSourceOptions,
          dataSourceFactory: async (options) => addTransactionalDataSource(new DataSource(options ?? dataSourceOptions)),
        }),
        TypeOrmModule.forRootAsync({ name: SRS_CONNECTION, useFactory: () => srsDataSourceOptions }),
        SrsBillingModule,
        PaymentStatusModule,
      ],
    }).compile()
    db = moduleRef.get(DataSource)
    other = await new DataSource({ ...dataSourceOptions, logging: false, poolSize: 3 } as typeof dataSourceOptions).initialize()
    job = moduleRef.get(PaymentStatusRefreshJob)
    writer = moduleRef.get(PaymentStatusWriter)
    reads = moduleRef.get(ReconciliationRepository)
    const [p]: Array<{ m: unknown }> = await other.query('SELECT COALESCE(MAX(id), 0) AS m FROM PAY_STATUS_PENDING')
    maxPendingBefore = Number(p.m)
    const [b]: Array<{ m: unknown }> = await other.query('SELECT COALESCE(MAX(id), 0) AS m FROM BILLING')
    maxBillingBefore = Number(b.m)
    const [almost]: Array<{ sid: unknown; line: unknown }> = await other.query(
      `SELECT s.id AS sid, MAX(IF(b.id IS NULL, r.id, NULL)) AS line
         FROM INVOICE_STATEMENT s
         JOIN INVOICE_STATEMENT_PAY_STATUS p ON p.id_statement = s.id AND p.payment_status = -1
         JOIN INVOICE_STATEMENT_INV_REL r ON r.id_statement = s.id
         LEFT JOIN BILLING_WO_REL b ON b.id_statement_inv_rel = r.id
        WHERE s.id_dealer_provider = ? AND s.estado = 1 AND s.statement_type IN (2, 3, 4)
          AND NOT EXISTS (SELECT 1 FROM BILLING_WO_REL w WHERE w.id_statement = s.id)
        GROUP BY s.id HAVING SUM(b.id IS NULL) = 1 AND COUNT(DISTINCT r.id) > 2 ORDER BY s.id DESC LIMIT 1`,
      [PROV],
    )
    if (!almost) throw new Error('Ninguna invoice de la copia tiene una sola línea sin cobrar')
    ;[PARTIAL, PARTIAL_UNPAID_LINE] = [Number(almost.sid), Number(almost.line)]
    const [free]: Array<{ id: unknown }> = await other.query(
      `SELECT s.id FROM INVOICE_STATEMENT s JOIN INVOICE_STATEMENT_PAY_STATUS p ON p.id_statement = s.id AND p.payment_status = 0
        WHERE s.id_dealer_provider = ? AND s.id_dealer = ? AND s.estado = 1 AND s.statement_type = 2
          AND (SELECT COUNT(*) FROM INVOICE_STATEMENT_INV_REL r WHERE r.id_statement = s.id) >= 2 ORDER BY s.id DESC LIMIT 1`,
      [PROV, DEALER],
    )
    if (!free) throw new Error(`El dealer ${DEALER} no tiene en la copia una invoice de WO sin cobrar`)
    WO1 = Number(free.id)
    expect(await stored(PARTIAL, other)).toEqual({ stored: -1, fn: -1 })
    expect(await stored(WO1, other)).toEqual({ stored: 0, fn: 0 })
    ready = true
  }, 120_000)

  afterAll(async () => {
    const errors: unknown[] = []
    const step = async (fn: () => Promise<unknown>) => {
      try {
        await fn()
      } catch (e) {
        errors.push(e)
      }
    }
    if (other?.isInitialized) {
      const created: Array<{ id: unknown }> = await other.query('SELECT id FROM BILLING WHERE id > ? AND check_number LIKE ?', [maxBillingBefore, '9T14%'])
      const ids = created.map((r) => Number(r.id))
      if (ids.length) {
        const marks = ids.map(() => '?').join(',')
        await step(() => other.query(`DELETE FROM BILLING_WO_REL WHERE id_billing IN (${marks})`, ids))
        await step(() => other.query(`DELETE FROM BILLING WHERE id IN (${marks})`, ids))
      }
      const invoices = [...touched, WO1, PARTIAL]
      // Si la preparación no terminó, no se escribió nada.
      if (!ready) {
        await other.destroy()
        await moduleRef?.close()
        return
      }
      await step(() => runInTransaction(() => writer.refreshBatchTx(invoices, [])))
      // Solo las anotaciones de esta prueba (las de otras sesiones no se tocan).
      await step(() => {
        const inv = invoices.map(() => '?').join(',')
        const bil = ids.length ? ids : [0]
        return other.query(
          `DELETE FROM PAY_STATUS_PENDING WHERE id > ?
              AND (id_statement IN (${inv}) OR id_billing IN (${bil.map(() => '?').join(',')})
                OR id_statement_inv_rel IN (SELECT r.id FROM INVOICE_STATEMENT_INV_REL r WHERE r.id_statement IN (${inv})))`,
          [maxPendingBefore, ...invoices, ...bil, ...invoices],
        )
      })
      await step(async () => expect(await stored(WO1, other)).toEqual({ stored: 0, fn: 0 }))
      await step(async () => expect(await stored(PARTIAL, other)).toEqual({ stored: -1, fn: -1 }))
      await step(() => other.destroy())
    }
    await moduleRef?.close()
    if (errors.length) throw errors[0]
  }, 300_000)

  // ------------------------------------------------------------------ Bajas (G2)

  it('quitar la única línea impaga de una invoice por el camino de legacy: la anotación lleva a esa invoice y el job la deja paga', async () => {
    await inRollback(async () => {
      // `api.billing.php` removeServFromwo → `InvoiceStatementService::deleteFisical` → `InvoiceStatementDao.php:659,669`.
      await db.query('DELETE FROM BILLING_WO_REL WHERE id_statement_inv_rel = ? AND IS_BILLING_ACTIVE(id_billing) = 0', [PARTIAL_UNPAID_LINE])
      await db.query('DELETE FROM INVOICE_STATEMENT_INV_REL WHERE id = ?', [PARTIAL_UNPAID_LINE])
      const annotations = await newAnnotations()
      expect(annotations.map((a) => a.idStatement)).toEqual([PARTIAL])
      const resolved = await job.resolve(annotations)
      expect([...resolved.values()]).toEqual([[PARTIAL]])
      expect(await stored(PARTIAL)).toEqual({ stored: -1, fn: 1 })
      await writer.refreshBatchTx([PARTIAL], annotations.map((a) => a.id))
      expect(await stored(PARTIAL)).toEqual({ stored: 1, fn: 1 })
      expect(await newAnnotations()).toEqual([])
    })
    expect(await stored(PARTIAL, other)).toEqual({ stored: -1, fn: -1 })
  })

  it('sacar un servicio de una WO ya facturada (`api.invoice.php` removeService): las anotaciones llevan a su invoice', async () => {
    const [target]: Array<{ sr: unknown; inv: unknown; svc: unknown; sid: unknown }> = await other.query(
      `SELECT sr.id AS sr, sr.id_invoice AS inv, sr.id_service_invoice AS svc, r.id_statement AS sid
         FROM INVOICE_STATEMENT_INV_REL r
         JOIN INVOICE_SERVICE_REL sr ON sr.id_invoice = r.id_invoice AND sr.id_service_invoice = r.id_invoice_service
        WHERE r.id_statement IN (SELECT s.id FROM INVOICE_STATEMENT s
                                  WHERE s.id_dealer_provider = ? AND s.id_dealer = ? AND s.estado = 1 AND s.id > 600000)
          AND (SELECT COUNT(*) FROM INVOICE_SERVICE_REL x WHERE x.id_invoice = r.id_invoice) >= 2
          AND NOT EXISTS (SELECT 1 FROM BILLING_WO_REL bw WHERE bw.id_statement_inv_rel = r.id)
          AND NOT EXISTS (SELECT 1 FROM BILLING_WO_REL bw WHERE bw.id_statement = r.id_statement)
        ORDER BY r.id DESC LIMIT 1`,
      [PROV, DEALER],
    )
    expect(target).toBeDefined()
    const sid = Number(target.sid)
    touched.add(sid)
    await inRollback(async () => {
      await db.query('DELETE FROM INVOICE_SERVICE_REL WHERE id = ?', [target.sr])
      await db.query('DELETE FROM INVOICE_STATEMENT_INV_REL WHERE id_invoice = ? AND id_invoice_service = ?', [target.inv, target.svc])
      const annotations = await newAnnotations()
      expect(annotations.some((a) => a.idInvoice === Number(target.inv))).toBe(true)
      expect(annotations.some((a) => a.idStatement === sid)).toBe(true)
      const resolved = await job.resolve(annotations)
      const sids = new Set([...resolved.values()].flat())
      expect(sids.has(sid)).toBe(true)
      await writer.refreshBatchTx([...sids], annotations.map((a) => a.id))
      const after = await stored(sid)
      expect(after.stored).toBe(after.fn)
    })
  })

  // ------------------------------------------------------------------ Concurrencia

  /**
   * Borrar una línea de `INVOICE_STATEMENT_INV_REL` revisa su FK hijo (`fk_billing_wo_rel_service`) con un candado de
   * hueco en `BILLING_WO_REL`: la otra sesión que cobra una línea vecina **espera** a que la primera termine. Eso ya pasaba
   * antes de la 038 (es de la FK, no de los triggers). Lo que se prueba: ninguna de las dos da error (ni 1442 ni
   * deadlock) y la que espera sigue sola apenas la otra termina.
   */
  it('dos sesiones a la vez sobre la misma invoice (sacar una línea y cobrar otra; agregar una línea y cobrarla entera) no se traban ni dan 1442', async () => {
    const lines: Array<{ id: unknown; inv: unknown; svc: unknown }> = await other.query(
      'SELECT id, id_invoice AS inv, id_invoice_service AS svc FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ? ORDER BY id LIMIT 2',
      [WO1],
    )
    touched.add(WO1)
    const a = other.createQueryRunner()
    const b = other.createQueryRunner()
    await a.connect()
    await b.connect()
    let check = 0
    try {
      // 1) A saca una línea (sin confirmar); B cobra otra línea de la misma invoice y confirma.
      await a.startTransaction()
      await a.query('DELETE FROM INVOICE_STATEMENT_INV_REL WHERE id = ?', [lines[0].id])
      await b.startTransaction()
      check = await insertCheck(b)
      let paid = false
      const pay = b
        .query('INSERT INTO BILLING_WO_REL (id_billing, id_statement, id_statement_inv_rel, nro_billed) VALUES (?, NULL, ?, 1)', [check, lines[1].id])
        .then(() => {
          paid = true
        })
      await sleep(1_000)
      const waited = !paid
      const t0 = Date.now()
      await a.rollbackTransaction()
      await pay
      await b.commitTransaction()
      console.log(`T14 concurrencia: el cobro ${waited ? 'esperó' : 'no esperó'} el borrado de la línea vecina; siguió ${Date.now() - t0} ms después`)
      expect(Date.now() - t0).toBeLessThan(5_000)

      // 2) A agrega una línea a la invoice (sin confirmar); B cobra la invoice entera y confirma.
      await a.startTransaction()
      // Una línea suelta (sin WO, como las de una Generic): la clave única (invoice, WO, servicio) no la choca.
      await a.query('INSERT INTO INVOICE_STATEMENT_INV_REL (id_statement, description, amount) VALUES (?, ?, 1)', [WO1, 'spec T14'])
      await b.startTransaction()
      const t1 = Date.now()
      await b.query('DELETE FROM BILLING_WO_REL WHERE id_billing = ?', [check])
      await b.query('INSERT INTO BILLING_WO_REL (id_billing, id_statement, id_statement_inv_rel, nro_billed) VALUES (?, ?, NULL, 1)', [check, WO1])
      await b.commitTransaction()
      expect(Date.now() - t1).toBeLessThan(5_000)
      await a.rollbackTransaction()

      // Las anotaciones de las dos sesiones quedaron, y el job deja la invoice igual a la función.
      const annotations: Array<{ c: unknown }> = await other.query(
        'SELECT COUNT(*) AS c FROM PAY_STATUS_PENDING WHERE id > ? AND (id_statement = ? OR id_statement_inv_rel = ?)',
        [maxPendingBefore, WO1, lines[1].id],
      )
      expect(Number(annotations[0].c)).toBeGreaterThan(0)
      await runInTransaction(() => writer.refreshBatchTx([WO1], []))
      expect(await stored(WO1, other)).toEqual({ stored: 1, fn: 1 })
    } finally {
      if (a.isTransactionActive) await a.rollbackTransaction()
      if (b.isTransactionActive) await b.rollbackTransaction()
      await a.release()
      await b.release()
      if (check) {
        await other.query('DELETE FROM BILLING_WO_REL WHERE id_billing = ?', [check])
        await other.query('DELETE FROM BILLING WHERE id = ?', [check])
      }
      await runInTransaction(() => writer.refreshBatchTx([WO1], []))
    }
    expect(await stored(WO1, other)).toEqual({ stored: 0, fn: 0 })
  })

  // ------------------------------------------------------------------ Orden (G3)

  it('una tanda del job mientras la conciliación cobra la misma invoice espera el candado y publica el estado nuevo', async () => {
    touched.add(WO1)
    const recon = other.createQueryRunner()
    await recon.connect()
    let check = 0
    try {
      // La conciliación: candado de la invoice (D2, candado 3), la fila del cheque, y todavía sin confirmar.
      await recon.startTransaction()
      check = await insertCheck(recon)
      await lockStatements(recon, [WO1])
      await recon.query('INSERT INTO BILLING_WO_REL (id_billing, id_statement, id_statement_inv_rel, nro_billed) VALUES (?, ?, NULL, 1)', [check, WO1])
      // El job toma la tanda: su primera sentencia es el mismo candado, así que espera.
      let done = false
      const batch = runInTransaction(() => writer.refreshBatchTx([WO1], [])).then((n) => {
        done = true
        return n
      })
      await sleep(1_500)
      expect(done).toBe(false)
      await recon.commitTransaction()
      expect(await batch).toBe(1)
      // Leyó después del candado: el estado nuevo (cobrada entera), nunca el de antes.
      expect(await stored(WO1, other)).toEqual({ stored: 1, fn: 1 })
    } finally {
      if (recon.isTransactionActive) await recon.rollbackTransaction()
      await recon.release()
      if (check) {
        await other.query('DELETE FROM BILLING_WO_REL WHERE id_billing = ?', [check])
        await other.query('DELETE FROM BILLING WHERE id = ?', [check])
      }
      await runInTransaction(() => writer.refreshBatchTx([WO1], []))
    }
    expect(await stored(WO1, other)).toEqual({ stored: 0, fn: 0 })
  })

  // ------------------------------------------------------------------ Lectores (T15)

  it('«Open invoices» con la tabla da las mismas invoices que con las funciones (3 dealers), con la tabla al día', () => inRollback(async () => {
    // En local el job no corre siempre: primero se procesa lo pendiente, como haría él, y al final se deshace.
    const n = (v: unknown) => (v == null ? null : Number(v))
    const queued: Array<Record<string, unknown>> = await db.query(
      'SELECT id, id_statement, id_statement_inv_rel, id_billing, id_invoice, id_employee_work FROM PAY_STATUS_PENDING ORDER BY id',
    )
    const resolved = await job.resolve(
      queued.map((r) => ({
        id: Number(r.id), idStatement: n(r.id_statement), idStatementInvRel: n(r.id_statement_inv_rel), idBilling: n(r.id_billing),
        idInvoice: n(r.id_invoice), idEmployeeWork: n(r.id_employee_work),
      })),
    )
    await writer.refreshBatchTx([...new Set([...resolved.values()].flat())], [])
    // §11.7 para la empresa: sin diferencias entre la tabla y la función.
    const [diff]: Array<{ c: unknown }> = await db.query(
      `SELECT COUNT(*) AS c FROM INVOICE_STATEMENT s LEFT JOIN INVOICE_STATEMENT_PAY_STATUS ps ON ps.id_statement = s.id
        WHERE s.id_dealer_provider = ? AND (ps.id_statement IS NULL OR ps.payment_status <> GET_STATEMENT_PAYMENT_STATUS(s.id))`,
      [PROV],
    )
    expect(Number(diff.c)).toBe(0)
    for (const idDealer of PARITY_DEALERS) {
      const ids = async (readersEnabled: boolean) => {
        // `includeZero: true`: el universo entero, sin el switch «Hide $0 invoices» (plan ocultar-invoices-en-cero).
        const where = reads.openWhere({ idDealerProvider: PROV, idDealer, q: null, wos: [], readersEnabled, includeZero: true })
        const started = Date.now()
        const rows: Array<{ id: unknown }> = await db.query(
          `SELECT s.id FROM INVOICE_STATEMENT s ${payStatusJoinSql(readersEnabled)} WHERE ${where.sql} ORDER BY s.id`,
          where.params,
        )
        return { ids: rows.map((r) => Number(r.id)), ms: Date.now() - started }
      }
      const table = await ids(true)
      const functions = await ids(false)
      console.log(`T15 «Open invoices» dealer ${idDealer}: ${table.ids.length} invoices; tabla ${table.ms} ms, funciones ${functions.ms} ms`)
      expect(table.ids.length).toBeGreaterThan(0)
      expect(table.ids).toEqual(functions.ids)
    }
  }))

  it('medición: el costo de los triggers al cargar 100 líneas de WO en una invoice (§7.10)', async () => {
    // Líneas sueltas (sin WO): la clave única (invoice, WO, servicio) no las choca; el trigger es el mismo.
    const values = Array.from({ length: 100 }, (_, i) => [WO1, `spec T15 ${i}`])
    const timeInsert = async (table: string) => {
      const started = Date.now()
      for (const v of values) {
        await db.query(`INSERT INTO ${table} (id_statement, description, amount) VALUES (?, ?, 1)`, v)
      }
      return Date.now() - started
    }
    await inRollback(async () => {
      await db.query('CREATE TEMPORARY TABLE tmp_t15_inv_rel LIKE INVOICE_STATEMENT_INV_REL')
      const before = (await newAnnotations()).length
      const without = await timeInsert('tmp_t15_inv_rel')
      const withTriggers = await timeInsert('INVOICE_STATEMENT_INV_REL')
      const added = (await newAnnotations()).length - before
      console.log(`T15 triggers: 100 líneas sin trigger ${without} ms, con trigger ${withTriggers} ms; ${added} anotaciones`)
      expect(added).toBe(100)
      expect(withTriggers).toBeLessThan(without + 2_000)
      await db.query('DROP TEMPORARY TABLE tmp_t15_inv_rel')
    })
  })
})
