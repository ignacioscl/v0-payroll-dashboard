/**
 * Schedule Billing (plans/plan-schedule-billing-v0, §12): el job contra la copia local de PROD y su base de jobs, **con la migration 043 aplicada**. Genera
 * invoices de verdad y **deja todo como estaba**: borra lo que crea al terminar cada prueba y otra vez en `afterAll`, y devuelve el
 * Lock Date y las fechas de alta que cambia por otra conexión.
 *
 * La noche no es una fija, porque el job local o PROD ya la facturaron: se pasan las WO del último día de estos dealers al día
 * siguiente, con sus invoices apagadas mientras dura la prueba, y se corre esa noche.
 *
 * Reglas de la copia que usa:
 * - 155 (dealer 931, empresa 79, «by Services» con servicio fijo, sin emails) y 153 (dealer 861, sin servicio, con
 *   emails): generan;
 * - 159 (dealer 204, autor 9339, operativo): con el Lock Date del dealer puesto, `blocked`;
 * - 8 (dealer fuera de la empresa): `skipped`, sin mail.
 *
 * El mail no sale nunca: sin `SCHEDULE_BILLING_DELIVERY_ENABLED` el job no llama al PHP (`suppressed`, D10). Sin la base, o si le falta algo, falla.
 */
import 'dotenv/config'
import { ConfigModule } from '@nestjs/config'
import { Test, TestingModule } from '@nestjs/testing'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { addTransactionalDataSource, initializeTransactionalContext } from 'typeorm-transactional'

import configuration from 'src/configuration'
import { dataSourceOptions } from 'src/typeorm.config'
import { SRS_CONNECTION, srsDataSourceOptions } from 'src/srs/srs.datasource'
import { JOBS_CONNECTION, jobsDataSourceOptions } from 'src/jobs/jobs.datasource'
import { JobRunModule } from 'src/features/job-run/job-run.module'
import { JobRunService } from 'src/features/job-run/service/job-run.service'
import { JobRunLogModule } from 'src/features/job-run-log/job-run-log.module'
import { JobRunLogService } from 'src/features/job-run-log/service/job-run-log.service'
import { ScheduleBillingRunService } from 'src/features/schedule-billing-run/service/schedule-billing-run.service'
import type { JobContext } from 'src/jobs/job.interface'
import { msgLogSchedule } from 'src/features/srs-invoice-statement/service/wo-invoice-facade.service'
import { ScheduleBillingJob } from './schedule-billing.job'
import { ScheduleBillingModule } from './schedule-billing.module'
import { NO_MARK, clearPending, localCopy, pendingMark } from 'src/testing/local-copy'

const { jobsDb: JOBS_DB } = localCopy()

/** La noche de la prueba: el día siguiente al último con WO de estos dealers. Nadie la facturó todavía. */
let DATE = ''
let NEXT_DATE = ''
const DEALERS = [931, 861, 204]
const PROV = 79
const R_FIXED = 155 // dealer 931, servicio 148112, autor 9339, sin emails
const R_BY_SERVICES = 153 // dealer 861, sin servicio, con emails
const R_BLOCKED = 159 // dealer 204, autor 9339
const R_OUTSIDE = 8 // dealer fuera de la empresa
const DEALER_BLOCKED = 204
const R_CUTOFF = 157 // dealer 204, dept 14723, servicio 147769
/** Usuario activo sin Admin ni permisos 75 / 138 sobre el dealer 204: el Lock Date lo frena. */
const OPERATIVE_NO_FREEZE = 11253
const OUR_RULES = [R_FIXED, R_BY_SERVICES, R_BLOCKED, R_OUTSIDE, R_CUTOFF]
/** Tablas de legacy que el job no puede tocar (§8.6): cuenta de filas antes y después. */
const UNTOUCHED = ['INVOICE', 'INVOICE_SERVICE_REL', 'INVOICE_STATEMENT_SCHEDULE', 'DEALER_REL', 'BILLING', 'BILLING_WO_REL', 'CONTRATISTA', 'CAR']

describe('schedule-billing — el job contra la copia local', () => {
  jest.setTimeout(300_000)
  let moduleRef: TestingModule
  /** Otra conexión, fuera de las transacciones del job: prepara datos, mira y limpia. */
  let other: DataSource
  let jobsDb: DataSource
  let job: ScheduleBillingJob
  let runs: ScheduleBillingRunService
  let jobRuns: JobRunService
  let jobLogs: JobRunLogService
  let migrated = false
  let pending = NO_MARK
  let movedWos: Array<{ id: number; fechaAlta: string }> = []
  let turnedOff: number[] = []
  /** Hasta leer el máximo no hay nada nuestro que borrar: con `null`, la limpieza no toca nada. */
  let maxStatementBefore: number | null = null
  /** Las corridas que crea la prueba: lo único que se borra de la base de jobs. */
  const createdRunIds: number[] = []
  let freezeRow: { id: number; dateFreeze: string | null } | null = null
  let authorRow: { id: number; idAuthor: number } | null = null
  const restoreAlta: Array<{ id: number; fechaAlta: string }> = []
  const savedEnv: Record<string, string | undefined> = {}

  const ctx = async (dryRun = false): Promise<JobContext> => {
    const run = await jobRuns.start({ jobName: 'schedule-billing', trigger: 'cli', status: 'running', payload: {}, host: 'test', pid: 0 })
    createdRunIds.push(run.id!)
    return {
      runId: run.id!,
      trigger: 'cli',
      dryRun,
      force: false,
      log: (level, message, context) => jobLogs.append(run.id!, level, message, context),
    }
  }

  /** Solo lo que creó la prueba: id posterior al máximo leído al empezar, nuestras reglas y el período de la noche. */
  const createdStatements = async (): Promise<Array<{ id: number; schedule: number; estado: number }>> => {
    if (maxStatementBefore === null || maxStatementBefore <= 0) return []
    const rows: Array<{ id: unknown; s: unknown; e: unknown }> = await other.query(
      `SELECT id, id_invoice_statement_schedule AS s, estado AS e FROM INVOICE_STATEMENT
        WHERE id > ? AND fecha_desde = ? AND fecha_hasta = ?
          AND id_invoice_statement_schedule IN (${OUR_RULES.map(() => '?').join(',')})`,
      [maxStatementBefore, DATE, DATE, ...OUR_RULES],
    )
    return rows.map((r) => ({ id: Number(r.id), schedule: Number(r.s), estado: Number(r.e) }))
  }

  const purge = async () => {
    const ids = (await createdStatements()).map((s) => s.id)
    if (ids.length) {
      const marks = ids.map(() => '?').join(',')
      const rels: Array<{ id: unknown }> = await other.query(`SELECT id FROM INVOICE_STATEMENT_INV_REL WHERE id_statement IN (${marks})`, ids)
      const relIds = rels.map((r) => Number(r.id))
      await other.query(`DELETE FROM LOG_CHANGE WHERE id_invoice_statement IN (${marks})`, ids)
      await other.query(`DELETE FROM INVOICE_STATEMENT_SEL_SER_REL WHERE id_statement IN (${marks})`, ids)
      await other.query(`DELETE FROM INVOICE_STATEMENT_INV_REL WHERE id_statement IN (${marks})`, ids)
      // La fila de estado de pago va antes de la invoice: su FK es ON DELETE RESTRICT (migration 038).
      await other.query(`DELETE FROM INVOICE_STATEMENT_PAY_STATUS WHERE id_statement IN (${marks})`, ids)
      await other.query(`DELETE FROM INVOICE_STATEMENT WHERE id IN (${marks})`, ids)
      // Lo que encolaron los triggers de estado de pago al insertar y al borrar.
      await other.query(`DELETE FROM PAY_STATUS_PENDING WHERE id_statement IN (${marks})`, ids)
      if (relIds.length) {
        await other.query(`DELETE FROM PAY_STATUS_PENDING WHERE id_statement_inv_rel IN (${relIds.map(() => '?').join(',')})`, relIds)
      }
    }
    // Solo las filas que grabaron las corridas de la prueba.
    if (createdRunIds.length) {
      await jobsDb.query(
        `DELETE FROM SCHEDULE_BILLING_RUN WHERE run_date = ? AND id_job_run IN (${createdRunIds.map(() => '?').join(',')})`,
        [DATE, ...createdRunIds],
      )
    }
  }

  /** Las corridas de la prueba y su log (al final, después de las filas que las referencian). */
  const purgeRuns = async () => {
    if (!createdRunIds.length) return
    const marks = createdRunIds.map(() => '?').join(',')
    await jobsDb.query(`DELETE FROM JOB_RUN_LOG WHERE id_job_run IN (${marks})`, createdRunIds)
    await jobsDb.query(`DELETE FROM JOB_RUN WHERE id IN (${marks}) AND host = 'test'`, createdRunIds)
  }

  const countRows = async (tables: string[]): Promise<Record<string, number>> => {
    const out: Record<string, number> = {}
    for (const t of tables) {
      const [r]: Array<{ n: unknown }> = await other.query(`SELECT COUNT(*) AS n FROM ${t}`)
      out[t] = Number(r.n)
    }
    return out
  }

  beforeAll(async () => {
    for (const k of ['SCHEDULE_BILLING_SINCE', 'SCHEDULE_BILLING_DELIVERY_ENABLED', 'JOBS_DEV_FORCE', 'NODE_ENV']) savedEnv[k] = process.env[k]
    process.env.SCHEDULE_BILLING_SINCE = '2026-12-01'
    delete process.env.SCHEDULE_BILLING_DELIVERY_ENABLED
    delete process.env.JOBS_DEV_FORCE
    process.env.NODE_ENV = 'test'

    initializeTransactionalContext()
    other = await new DataSource({ ...dataSourceOptions, logging: false, poolSize: 2 } as typeof dataSourceOptions).initialize()
    jobsDb = await new DataSource({ ...jobsDataSourceOptions, name: 'jobs-test', logging: false } as typeof jobsDataSourceOptions).initialize()
    const [t]: Array<{ n: unknown }> = await jobsDb.query(
      "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'SCHEDULE_BILLING_RUN'",
      [JOBS_DB],
    )
    migrated = Number(t.n) === 1
    if (!migrated) throw new Error('A la base de jobs local le falta SCHEDULE_BILLING_RUN: corré la migration 043')
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ load: [configuration], isGlobal: true }),
        TypeOrmModule.forRootAsync({
          useFactory: () => dataSourceOptions,
          dataSourceFactory: async (options) => addTransactionalDataSource(new DataSource(options ?? dataSourceOptions)),
        }),
        TypeOrmModule.forRootAsync({ name: SRS_CONNECTION, useFactory: () => srsDataSourceOptions }),
        TypeOrmModule.forRootAsync({ name: JOBS_CONNECTION, useFactory: () => jobsDataSourceOptions }),
        JobRunModule,
        JobRunLogModule,
        ScheduleBillingModule,
      ],
    }).compile()
    job = moduleRef.get(ScheduleBillingJob)
    runs = moduleRef.get(ScheduleBillingRunService)
    jobRuns = moduleRef.get(JobRunService)
    jobLogs = moduleRef.get(JobRunLogService)

    const [max]: Array<{ m: unknown }> = await other.query('SELECT COALESCE(MAX(id), 0) AS m FROM INVOICE_STATEMENT')
    maxStatementBefore = Number(max.m)
    const [last]: Array<{ d: string; date: string; next: string }> = await other.query(
      `SELECT DATE_FORMAT(m, '%Y-%m-%d') AS d, DATE_FORMAT(m + INTERVAL 1 DAY, '%Y-%m-%d') AS date, DATE_FORMAT(m + INTERVAL 2 DAY, '%Y-%m-%d') AS next
         FROM (SELECT DATE(MAX(i.fecha_alta)) AS m FROM INVOICE i JOIN DEPARTMENT dp ON dp.id = i.id_department
                WHERE i.id_dealer_provider = ? AND i.estado = 1 AND dp.id_dealer IN (${DEALERS.join(',')})) t`,
      [PROV],
    )
    ;[DATE, NEXT_DATE] = [last.date, last.next]
    // Ninguna de nuestras reglas tiene invoices de ese período.
    const [pre]: Array<{ n: unknown }> = await other.query(
      `SELECT COUNT(*) AS n FROM INVOICE_STATEMENT WHERE fecha_desde = ? AND fecha_hasta = ?
         AND id_invoice_statement_schedule IN (${OUR_RULES.map(() => '?').join(',')})`,
      [DATE, DATE, ...OUR_RULES],
    )
    expect(Number(pre.n)).toBe(0)
    // Tampoco filas de registro de esa noche: la prueba solo borra las que graban sus corridas.
    const [preRuns]: Array<{ n: unknown }> = await jobsDb.query(
      `SELECT COUNT(*) AS n FROM SCHEDULE_BILLING_RUN WHERE run_date = ? AND id_schedule IN (${OUR_RULES.map(() => '?').join(',')})`,
      [DATE, ...OUR_RULES],
    )
    expect(Number(preRuns.n)).toBe(0)

    pending = await pendingMark(other)
    const wos: Array<{ id: unknown; f: string }> = await other.query(
      `SELECT i.id, DATE_FORMAT(i.fecha_alta, '%Y-%m-%d %H:%i:%s') AS f FROM INVOICE i JOIN DEPARTMENT dp ON dp.id = i.id_department
        WHERE i.id_dealer_provider = ? AND i.estado = 1 AND dp.id_dealer IN (${DEALERS.join(',')}) AND i.fecha_alta >= ? AND i.fecha_alta < ?`,
      [PROV, last.d, DATE],
    )
    movedWos = wos.map((w) => ({ id: Number(w.id), fechaAlta: w.f }))
    const inWos = movedWos.map((w) => w.id).join(',')
    const active: Array<{ id: unknown }> = await other.query(
      `SELECT DISTINCT s.id FROM INVOICE_STATEMENT s JOIN INVOICE_STATEMENT_INV_REL r ON r.id_statement = s.id
        WHERE r.id_invoice IN (${inWos}) AND s.estado = 1`,
    )
    turnedOff = active.map((s) => Number(s.id))
    if (turnedOff.length) await other.query(`UPDATE INVOICE_STATEMENT SET estado = 0 WHERE id IN (${turnedOff.join(',')})`)
    await other.query(`UPDATE INVOICE SET fecha_alta = fecha_alta + INTERVAL 1 DAY WHERE id IN (${inWos})`)
  }, 300_000)

  afterAll(async () => {
    const errors: unknown[] = []
    const step = async (fn: () => Promise<unknown>) => {
      try {
        await fn()
      } catch (e) {
        errors.push(e)
      }
    }
    if (migrated) {
      await step(purge)
      if (freezeRow) await step(() => other.query('UPDATE DEALER_REL SET date_freeze = ? WHERE id = ?', [freezeRow!.dateFreeze, freezeRow!.id]))
      if (authorRow) {
        await step(() =>
          other.query('UPDATE INVOICE_STATEMENT_SCHEDULE SET id_author = ? WHERE id = ?', [authorRow!.idAuthor, authorRow!.id]),
        )
      }
      // Primero la que movió la última prueba, después todas a su día.
      for (const r of restoreAlta) await step(() => other.query('UPDATE INVOICE SET fecha_alta = ? WHERE id = ?', [r.fechaAlta, r.id]))
      for (const w of movedWos) await step(() => other.query('UPDATE INVOICE SET fecha_alta = ? WHERE id = ?', [w.fechaAlta, w.id]))
      if (turnedOff.length) await step(() => other.query(`UPDATE INVOICE_STATEMENT SET estado = 1 WHERE id IN (${turnedOff.join(',')})`))
      await step(() => clearPending(other, pending, { id_statement: turnedOff, id_invoice: movedWos.map((w) => w.id) }))
      await step(purgeRuns)
    }
    await step(() => other?.destroy())
    await step(() => jobsDb?.destroy())
    await moduleRef?.close()
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    if (errors.length) throw errors[0]
  }, 300_000)

  it('genera con la regla, el período, el autor y su Log; repetir no duplica (D1, D5, D14)', async () => {
    const before = await countRows(UNTOUCHED)
    const res = await job.run({ date: DATE, scheduleIds: [R_FIXED, R_BY_SERVICES] }, await ctx())
    expect(res.itemsFailed).toBe(0)
    const created = await createdStatements()
    expect(created.length).toBeGreaterThanOrEqual(2)
    const rows: Array<Record<string, unknown>> = await other.query(
      `SELECT s.id, s.id_invoice_statement_schedule AS sch, DATE_FORMAT(s.fecha_desde,'%Y-%m-%d') AS d,
              DATE_FORMAT(s.fecha_hasta,'%Y-%m-%d') AS h, s.id_author AS a, sc.id_author AS ra,
              (SELECT COUNT(*) FROM INVOICE_STATEMENT_INV_REL r WHERE r.id_statement = s.id) AS nlines,
              (SELECT l.desc_cambio FROM LOG_CHANGE l WHERE l.id_invoice_statement = s.id ORDER BY l.id DESC LIMIT 1) AS log
         FROM INVOICE_STATEMENT s JOIN INVOICE_STATEMENT_SCHEDULE sc ON sc.id = s.id_invoice_statement_schedule
        WHERE s.id IN (${created.map(() => '?').join(',')})`,
      created.map((c) => c.id),
    )
    for (const r of rows) {
      expect(r).toMatchObject({ d: DATE, h: DATE })
      expect(Number(r.a)).toBe(Number(r.ra))
      expect(Number(r.nlines)).toBeGreaterThan(0)
      expect(String(r.log)).toBe(msgLogSchedule(Number(r.sch)))
    }
    const row = await runs.get(R_FIXED, DATE)
    expect(row).toMatchObject({ status: 'generated', mailStatus: 'no_recipients' })
    expect(await runs.get(R_BY_SERVICES, DATE)).toMatchObject({ status: 'generated', mailStatus: 'suppressed' })

    // Repetir la corrida no crea nada (D5).
    await job.run({ date: DATE, scheduleIds: [R_FIXED, R_BY_SERVICES] }, await ctx())
    expect((await createdStatements()).length).toBe(created.length)
    // Solo escribió las tablas de §8.6 (y los triggers de estado de pago).
    expect(await countRows(UNTOUCHED)).toEqual(before)
  })

  it('una fila perdida después del COMMIT se reconstruye sin generar; tampoco si las invoices se eliminaron (D5)', async () => {
    const created = (await createdStatements()).filter((s) => s.schedule === R_FIXED)
    expect(created.length).toBeGreaterThan(0)
    await jobsDb.query('DELETE FROM SCHEDULE_BILLING_RUN WHERE id_schedule = ? AND run_date = ?', [R_FIXED, DATE])
    await job.run({ date: DATE, scheduleIds: [R_FIXED] }, await ctx())
    expect((await createdStatements()).filter((s) => s.schedule === R_FIXED).length).toBe(created.length)
    expect(await runs.get(R_FIXED, DATE)).toMatchObject({ status: 'generated' })

    // Un operador las elimina y se pierde la fila: no se reemiten.
    await other.query(`UPDATE INVOICE_STATEMENT SET estado = 0 WHERE id IN (${created.map(() => '?').join(',')})`, created.map((c) => c.id))
    await jobsDb.query('DELETE FROM SCHEDULE_BILLING_RUN WHERE id_schedule = ? AND run_date = ?', [R_FIXED, DATE])
    await job.run({ date: DATE, scheduleIds: [R_FIXED] }, await ctx())
    const after = (await createdStatements()).filter((s) => s.schedule === R_FIXED)
    expect(after.length).toBe(created.length)
    expect(after.every((s) => s.estado === 0)).toBe(true)
    expect(await runs.get(R_FIXED, DATE)).toMatchObject({ status: 'generated', invoices: 0 })
  })

  it('Lock Date: la regla queda blocked sin mail y las demás corren; la regla 8 queda skipped sin mail (D4, D6, D7)', async () => {
    const [rel]: Array<{ id: unknown; f: string | null }> = await other.query(
      `SELECT id, DATE_FORMAT(date_freeze, '%Y-%m-%d') AS f FROM DEALER_REL
        WHERE id_dealer_customer = ? AND id_dealer_provider = ? AND estado = 1 ORDER BY fecha_ini, id LIMIT 1`,
      [DEALER_BLOCKED, PROV],
    )
    freezeRow = { id: Number(rel.id), dateFreeze: rel.f }
    // Todos los autores de las reglas activas de la copia son Admin, y para un Admin CHECK_DATE_FREEZE da siempre 1:
    // la regla 159 pasa un momento a un usuario sin permiso sobre el Lock Date.
    const [auth]: Array<{ a: unknown }> = await other.query('SELECT id_author AS a FROM INVOICE_STATEMENT_SCHEDULE WHERE id = ?', [R_BLOCKED])
    authorRow = { id: R_BLOCKED, idAuthor: Number(auth.a) }
    await other.query('UPDATE INVOICE_STATEMENT_SCHEDULE SET id_author = ? WHERE id = ?', [OPERATIVE_NO_FREEZE, R_BLOCKED])
    await other.query('UPDATE DEALER_REL SET date_freeze = ? WHERE id = ?', [NEXT_DATE, freezeRow.id])
    const [chk]: Array<{ r: unknown }> = await other.query('SELECT CHECK_DATE_FREEZE(?, ?, ?, ?) AS r', [
      OPERATIVE_NO_FREEZE,
      DEALER_BLOCKED,
      PROV,
      DATE,
    ])
    expect(Number(chk.r)).toBe(0)

    await job.run({ date: DATE, scheduleIds: [R_BLOCKED, R_OUTSIDE, R_FIXED] }, await ctx())
    expect(await runs.get(R_BLOCKED, DATE)).toMatchObject({ status: 'blocked', mailStatus: null })
    expect(await runs.get(R_OUTSIDE, DATE)).toMatchObject({ status: 'skipped', mailStatus: null })
    expect((await createdStatements()).filter((s) => s.schedule === R_BLOCKED || s.schedule === R_OUTSIDE)).toEqual([])

    await other.query('UPDATE DEALER_REL SET date_freeze = ? WHERE id = ?', [freezeRow.dateFreeze, freezeRow.id])
    freezeRow = null
    await other.query('UPDATE INVOICE_STATEMENT_SCHEDULE SET id_author = ? WHERE id = ?', [authorRow.idAuthor, authorRow.id])
    authorRow = null
  })

  it('dryRun no escribe nada de negocio ni el registro', async () => {
    const tables = ['INVOICE_STATEMENT', 'INVOICE_STATEMENT_INV_REL', 'INVOICE_STATEMENT_SEL_SER_REL', 'LOG_CHANGE', ...UNTOUCHED]
    const before = await countRows(tables)
    const [rb]: Array<{ n: unknown }> = await jobsDb.query('SELECT COUNT(*) AS n FROM SCHEDULE_BILLING_RUN')
    await job.run({ date: DATE, scheduleIds: [R_BLOCKED] }, await ctx(true))
    expect(await countRows(tables)).toEqual(before)
    const [ra]: Array<{ n: unknown }> = await jobsDb.query('SELECT COUNT(*) AS n FROM SCHEDULE_BILLING_RUN')
    expect(Number(ra.n)).toBe(Number(rb.n))
  })

  it('una WO dada de alta a las 23:57 de esa noche no entra (D12)', async () => {
    await purge()
    // Una WO del filtro de la regla 157 (dealer 204), movida a las 23:57 de esa noche.
    const [wo]: Array<{ id: unknown; f: string }> = await other.query(
      `SELECT i.id, DATE_FORMAT(i.fecha_alta, '%Y-%m-%d %H:%i:%s') AS f FROM INVOICE i
         JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id AND isr.id_service_invoice = 147769
        WHERE i.id_dealer_provider = ? AND i.id_department = 14723 AND i.fecha_alta >= ? AND i.fecha_alta < ?
          AND i.estado = 1 AND i.wo_imported = 0 AND isr.price > 0
        ORDER BY i.id LIMIT 1`,
      [PROV, DATE, NEXT_DATE],
    )
    expect(wo).toBeDefined()
    restoreAlta.push({ id: Number(wo.id), fechaAlta: wo.f })
    await other.query('UPDATE INVOICE SET fecha_alta = ? WHERE id = ?', [`${DATE} 23:57:00`, Number(wo.id)])

    await job.run({ date: DATE, scheduleIds: [R_CUTOFF] }, await ctx())
    const [n]: Array<{ n: unknown }> = await other.query(
      'SELECT COUNT(*) AS n FROM INVOICE_STATEMENT_INV_REL r JOIN INVOICE_STATEMENT s ON s.id = r.id_statement WHERE r.id_invoice = ? AND s.id > ?',
      [Number(wo.id), maxStatementBefore],
    )
    expect(Number(n.n)).toBe(0)
    // Las demás WO del día sí entraron.
    expect(await runs.get(R_CUTOFF, DATE)).toMatchObject({ status: 'generated' })

    await other.query('UPDATE INVOICE SET fecha_alta = ? WHERE id = ?', [wo.f, Number(wo.id)])
    restoreAlta.pop()
  })
})
