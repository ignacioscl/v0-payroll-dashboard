/**
 * Billing › Reconciliations (plans/plan-reconciliations-v0, T5, T6 y T11.2): las escrituras de Nest contra la copia
 * local de PROD, con las migrations 037 y 038 aplicadas.
 * **Escribe y deja todo como estaba:**
 * - lo que se puede deshacer corre dentro de una transacción de afuera que se revierte siempre (`inRollback`);
 * - lo que necesita transacciones reales (dos a la vez, borrar el cheque 22341) borra lo que crea al terminar, devuelve
 *   las filas que borró con sus mismos ids y recalcula el estado de pago de lo que tocó.
 *
 * Datos (Auto Wax, empresa 79, dealer 664): dos invoices de WO con diez líneas o más, una individual, una Generic sin horas y una
 * TTK, las cinco sin cobrar. El admin 76 (Admin Company de la 79). Sin la base, o si le falta algo, falla.
 */
import 'dotenv/config'
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { Test, TestingModule } from '@nestjs/testing'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { addTransactionalDataSource, initializeTransactionalContext, runInTransaction } from 'typeorm-transactional'

import configuration from 'src/configuration'
import { dataSourceOptions } from 'src/typeorm.config'
import { SRS_CONNECTION, srsDataSourceOptions } from 'src/srs/srs.datasource'
import { SrsContext } from 'src/srs/auth/srs-auth-context.service'
import { PaymentStatusWriter } from 'src/srs/billing/payment-status/payment-status.writer'
import { ReconciliationRepository } from 'src/srs/billing/repository/reconciliation.repository'
import { ReconciliationService } from 'src/srs/billing/service/reconciliation.service'
import { SrsBillingModule } from 'src/srs/billing/srs-billing.module'
import { LOG_JSON_MAX_BYTES } from 'src/features/srs-log-change/service/log-change.service'
import { ReconciliationConflictError, ReconciliationFieldError } from './reconciliation-conflict.error'
import { MSG_COMPLETE_EMPTY, MSG_ITEM_REPEATED, MSG_WHOLE_AND_LINES, MSG_WHOLE_ONLY, ReconciliationFacadeService } from './service/reconciliation-facade.service'
import { ReconciliationRulesRepository } from './repository/reconciliation-rules.repository'
import { SrsBillingFeatureModule } from './srs-billing.module'
import { NO_MARK, localCopy } from 'src/testing/local-copy'

localCopy()

const PROV = 79
const DEALER = 664
/** Sin ningún cobro, elegidas en el `beforeAll`: las que se escriben acá se cobran en PROD al tiempo. */
let WO1 = 0 // by Services, la que más líneas tiene
let WO2 = 0 // by Services, la segunda
let IND = 0 // individual
let GEN = 0 // Generic sin horas
let TTK = 0
let TTK_LINE = 0
let WO1_NRO = ''
let WO2_NRO = ''
const OTHER_DEALER_INV = 617482 // dealer 353 de la 79
const FOREIGN_INV = 617522 // empresa 188
const GEN_PAID_BY_LINES = 595724 // dealer 290: Generic cobrada por todas sus líneas libres (D21)
const MIXED_GENERIC = 237894 // ACG55148, dealer 344: líneas libres + horas (D19)
const PARTIAL = 18025

const admin = (idDealerProvider: number, idUsuario: number): SrsContext => ({
  idUsuario,
  idUsuarioRolrel: null,
  idRol: 2,
  idDealerProvider,
  isUserDealer: false,
  isActive: true,
})
const AW = admin(PROV, 76)
const GC = admin(188, 78)
const DIAMOND = admin(70, 484)

class Rollback extends Error {}

/** Corre la prueba dentro de una transacción y la deshace siempre (el error propio sale al final). */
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

/** El error que tiró la promesa (falla si no tiró). */
async function caught(p: Promise<unknown>): Promise<any> {
  try {
    await p
  } catch (e) {
    return e
  }
  throw new Error('expected an error')
}

let seq = 0
const checkNumber = () => `9${Date.now() % 1_000_000_000}${seq++}`

describe('Reconciliations — las escrituras contra la copia local', () => {
  jest.setTimeout(300_000)
  let moduleRef: TestingModule
  let db: DataSource
  let other: DataSource
  let facade: ReconciliationFacadeService
  let screen: ReconciliationService
  let reads: ReconciliationRepository
  let writer: PaymentStatusWriter
  const created = new Set<number>()
  const touchedInvoices = new Set<number>()
  let maxPendingBefore = NO_MARK
  let maxLogBefore = NO_MARK
  const lines: Record<number, number[]> = {}

  const start = (ctx = AW, patch: Record<string, unknown> = {}) =>
    facade.start(ctx, { idDealer: DEALER, checkNumber: checkNumber(), checkDate: '2026-11-20', amount: 500, notes: 'spec', ...patch } as any)

  /** Las filas del cheque, leídas por la misma conexión que la prueba. */
  const rowsOf = async (idBilling: number) =>
    (await db.query('SELECT id, id_statement, id_statement_inv_rel, nro_billed FROM BILLING_WO_REL WHERE id_billing = ? ORDER BY id', [idBilling])) as Array<Record<string, unknown>>

  /** Invoices cuyo estado guardado no es el de la función (tiene que dar 0). */
  const payStatusDiff = async (ids: number[], runner: { query: DataSource['query'] } = db) => {
    if (!ids.length) return 0
    const rows: Array<{ c: unknown }> = await runner.query(
      `SELECT COUNT(*) AS c FROM INVOICE_STATEMENT s LEFT JOIN INVOICE_STATEMENT_PAY_STATUS ps ON ps.id_statement = s.id
        WHERE s.id IN (${ids.map(() => '?').join(',')})
          AND (ps.id_statement IS NULL OR ps.payment_status <> GET_STATEMENT_PAYMENT_STATUS(s.id))`,
      ids,
    )
    return Number(rows[0].c)
  }

  const track = (...ids: number[]) => ids.forEach((id) => touchedInvoices.add(id))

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
        SrsBillingFeatureModule,
      ],
    }).compile()
    db = moduleRef.get(DataSource)
    other = await new DataSource({ ...dataSourceOptions, logging: false, poolSize: 2 } as typeof dataSourceOptions).initialize()
    facade = moduleRef.get(ReconciliationFacadeService)
    screen = moduleRef.get(ReconciliationService)
    reads = moduleRef.get(ReconciliationRepository)
    writer = moduleRef.get(PaymentStatusWriter)

    const [p]: Array<{ m: unknown }> = await other.query('SELECT COALESCE(MAX(id), 0) AS m FROM PAY_STATUS_PENDING')
    maxPendingBefore = Number(p.m)
    const [l]: Array<{ m: unknown }> = await other.query('SELECT COALESCE(MAX(id), 0) AS m FROM LOG_CHANGE')
    maxLogBefore = Number(l.m)
    const unpaid: Array<{ id: unknown; nro: string; t: unknown; n: unknown; hours: unknown }> = await other.query(
      `SELECT s.id, s.full_nro AS nro, s.statement_type AS t, COUNT(r.id) AS n, COUNT(r.id_employee_work) AS hours
         FROM INVOICE_STATEMENT s JOIN INVOICE_STATEMENT_INV_REL r ON r.id_statement = s.id
         -- Con su estado ya calculado: la limpieza lo recalcula y no tiene que agregar una fila que no estaba.
         JOIN INVOICE_STATEMENT_PAY_STATUS p ON p.id_statement = s.id AND p.payment_status = 0
        WHERE s.id_dealer_provider = ? AND s.id_dealer = ? AND s.estado = 1 AND s.fecha_desde >= '2026-10-01'
          AND s.statement_type IN (1, 2, 5, 6) AND GET_STATEMENT_PAYMENT_STATUS(s.id) = 0
          AND NOT EXISTS (SELECT 1 FROM BILLING_WO_REL bw WHERE bw.id_statement = s.id)
          AND NOT EXISTS (SELECT 1 FROM BILLING_WO_REL bw JOIN INVOICE_STATEMENT_INV_REL x ON x.id = bw.id_statement_inv_rel WHERE x.id_statement = s.id)
          AND GET_TOTAL_BY_STATEMENT(s.id, s.discount, NULL, s.discount_type, NULL) > 0
        GROUP BY s.id ORDER BY n DESC, s.id DESC`,
      [PROV, DEALER],
    )
    const pick = (type: number, what: string, ok: (r: (typeof unpaid)[number]) => boolean = () => true, skip = 0) => {
      const found = unpaid.filter((r) => Number(r.t) === type && ok(r))[skip]
      if (!found) throw new Error(`El dealer ${DEALER} no tiene en la copia ${what} sin cobrar`)
      return found
    }
    const [first, second] = [0, 1].map((skip) => pick(2, 'dos invoices «by Services» con diez líneas', (r) => Number(r.n) >= 10, skip))
    ;[WO1, WO1_NRO, WO2, WO2_NRO] = [Number(first.id), first.nro, Number(second.id), second.nro]
    IND = Number(pick(1, 'una individual').id)
    GEN = Number(pick(6, 'una Generic sin horas', (r) => Number(r.hours) === 0).id)
    TTK = Number(pick(5, 'una TTK', (r) => Number(r.hours) > 0).id)
    const [punch]: Array<{ id: unknown }> = await other.query(
      'SELECT id FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ? AND id_employee_work IS NOT NULL ORDER BY id LIMIT 1',
      [TTK],
    )
    TTK_LINE = Number(punch.id)
    for (const sid of [WO1, WO2]) {
      const rows: Array<{ id: unknown }> = await other.query('SELECT id FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ? ORDER BY id', [sid])
      lines[sid] = rows.map((r) => Number(r.id))
    }
    // Las invoices de la prueba tienen que estar sin ningún cobro; si otra sesión las cobró, se avisa claro.
    const paid: Array<{ id: unknown }> = await other.query(
      `SELECT id FROM INVOICE_STATEMENT WHERE id IN (?, ?, ?, ?, ?) AND GET_STATEMENT_PAYMENT_STATUS(id) <> 0`,
      [WO1, WO2, IND, GEN, TTK],
    )
    expect(paid).toEqual([])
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
      const ids = [...created]
      if (ids.length) {
        const marks = ids.map(() => '?').join(',')
        await step(async () => {
          const rows: Array<{ sid: unknown }> = await other.query(
            `SELECT DISTINCT COALESCE(bw.id_statement, r.id_statement) AS sid FROM BILLING_WO_REL bw
               LEFT JOIN INVOICE_STATEMENT_INV_REL r ON r.id = bw.id_statement_inv_rel WHERE bw.id_billing IN (${marks})`,
            ids,
          )
          rows.forEach((r) => touchedInvoices.add(Number(r.sid)))
        })
        await step(() => other.query(`DELETE FROM BILLING_WO_REL WHERE id_billing IN (${marks})`, ids))
        await step(() => other.query(`DELETE FROM LOG_CHANGE WHERE id_billing IN (${marks})`, ids))
        await step(() => other.query(`DELETE FROM BILLING WHERE id IN (${marks})`, ids))
      }
      const invoices = [...touchedInvoices]
      if (invoices.length) await step(() => runInTransaction(() => writer.refreshBatchTx(invoices, [])))
      // Las anotaciones que dejaron los triggers por esta prueba (las de otras sesiones no se tocan).
      await step(async () => {
        const inv = invoices.length ? invoices : [0]
        const bil = ids.length ? ids : [0]
        await other.query(
          `DELETE FROM PAY_STATUS_PENDING WHERE id > ?
              AND (id_statement IN (${inv.map(() => '?').join(',')}) OR id_billing IN (${bil.map(() => '?').join(',')})
                OR id_statement_inv_rel IN (SELECT r.id FROM INVOICE_STATEMENT_INV_REL r WHERE r.id_statement IN (${inv.map(() => '?').join(',')})))`,
          [maxPendingBefore, ...inv, ...bil, ...inv],
        )
      })
      await step(() => other.destroy())
    }
    await moduleRef?.close()
    if (errors.length) throw errors[0]
  }, 300_000)

  // ------------------------------------------------------------------ Start, Save check, Check #

  it('Start graba el cheque Pending, del dealer y con su log; el Check # repetido va al campo', async () => {
    await inRollback(async () => {
      const number = checkNumber()
      const check = await start(AW, { checkNumber: number })
      expect(check).toMatchObject({ idDealer: DEALER, checkNumber: number, amount: 500, total: 0, balance: 500, status: 0, items: 0, canEdit: true })
      const logs: Array<{ desc_cambio: string; desc_json: string }> = await db.query('SELECT desc_cambio, desc_json FROM LOG_CHANGE WHERE id_billing = ?', [check.id])
      expect(logs.map((l) => l.desc_cambio)).toEqual(['Check started'])
      const err = await caught(start(AW, { checkNumber: number }))
      expect(err).toBeInstanceOf(ReconciliationFieldError)
      expect(err.validationErrors[0]).toEqual({ field: 'checkNumber', message: `Check # ${number} already exists for this dealer.` })
    })
  })

  it('D16: el alta valida todo; el mismo Check # repetido de hoy se puede guardar si no se cambia (D9)', async () => {
    const bad = await caught(start(AW, { checkNumber: '12a', amount: 1.234, checkDate: '2026-02-30' }))
    expect(bad).toBeInstanceOf(ReconciliationFieldError)
    expect(bad.validationErrors.map((e: { field: string }) => e.field)).toEqual(['checkNumber', 'checkDate', 'amount'])
    await inRollback(async () => {
      // Hay 3 pares dealer + Check # repetidos de antes (9251 y 13527, de dealers que ya no trabajan con su empresa): se
      // arma uno igual en el 664, por la misma transacción que se deshace, como lo grabaría legacy.
      const first = await start()
      const result = await db.query(
        `INSERT INTO BILLING (id_autor, id_dealer_provider, id_dealer, check_number, amount, observation, fecha, is_partial)
         VALUES (76, ?, ?, ?, 10, NULL, '2026-11-20', 0)`,
        [PROV, DEALER, first.checkNumber],
      )
      const dup = Number(result.insertId)
      const saved = await facade.saveCheck(AW, dup, { checkNumber: first.checkNumber, checkDate: '2026-11-20', amount: 10, notes: 'spec' } as any)
      expect(saved.notes).toBe('spec')
      const other2 = await start()
      const err = await caught(facade.saveCheck(AW, dup, { checkNumber: other2.checkNumber, checkDate: '2026-11-20', amount: 10, notes: null } as any))
      expect(err).toBeInstanceOf(ReconciliationFieldError)
      expect(err.code).toBe('CHECK_EXISTS')
      // Un monto viejo fuera de rango que no se toca se puede seguir guardando (D16: solo lo que cambia).
      await db.query('UPDATE BILLING SET amount = -5 WHERE id = ?', [dup])
      expect((await facade.saveCheck(AW, dup, { checkNumber: first.checkNumber, checkDate: '2026-11-20', amount: -5, notes: 'z' } as any)).amount).toBe(-5)
    })
  })

  it('Save check: el dealer sale de BILLING (D15) y un Reconciled sigue Reconciled', async () => {
    await inRollback(async () => {
      const check = await start()
      await facade.changeItems(AW, check.id, { add: [{ idStatement: IND }] })
      const total = (await facade.saveCheck(AW, check.id, { checkNumber: check.checkNumber, checkDate: '2026-11-21', amount: 85, notes: 'x' } as any)).total
      const done = await facade.complete(AW, check.id, { amount: 85, total })
      expect(done.status).toBe(1)
      const saved = await facade.saveCheck(AW, check.id, { idDealer: 353, checkNumber: check.checkNumber, checkDate: '2026-11-22', amount: 85, notes: 'y' } as any)
      expect(saved).toMatchObject({ idDealer: DEALER, status: 1, checkDate: '2026-11-22' })
    })
  })

  // ------------------------------------------------------------------ tildar (D3, D6, D19, D20)

  it('entera, líneas, entera a líneas en el mismo pedido y el estado de pago igual a la función', async () => {
    await inRollback(async () => {
      const check = await start()
      const a = await facade.changeItems(AW, check.id, { add: [{ idStatement: WO1 }] })
      expect(a.items).toBe(1)
      expect(a.total).toBeGreaterThan(0)
      expect(await payStatusDiff([WO1])).toBe(0)
      const [whole] = await rowsOf(check.id)
      const b = await facade.changeItems(AW, check.id, {
        remove: [Number(whole.id)],
        add: lines[WO1].slice(0, 3).map((idStatementInvRel) => ({ idStatementInvRel })),
      })
      expect(b.items).toBe(3)
      const rows = await rowsOf(check.id)
      expect(rows.map((r) => [r.id_statement, Number(r.id_statement_inv_rel), Number(r.nro_billed)])).toEqual(
        lines[WO1].slice(0, 3).map((rel) => [null, rel, 1]),
      )
      expect(await payStatusDiff([WO1])).toBe(0)
      const [st]: Array<{ s: unknown }> = await db.query('SELECT payment_status AS s FROM INVOICE_STATEMENT_PAY_STATUS WHERE id_statement = ?', [WO1])
      expect(Number(st.s)).toBe(-1)
    })
  })

  it('D3 dentro del pedido: la invoice entera y su línea juntas, o un ítem repetido, dan 400', async () => {
    await inRollback(async () => {
      const check = await start()
      expect((await caught(facade.changeItems(AW, check.id, { add: [{ idStatement: WO1 }, { idStatementInvRel: lines[WO1][0] }] }))).message).toBe(MSG_WHOLE_AND_LINES)
      expect((await caught(facade.changeItems(AW, check.id, { add: [{ idStatement: WO1 }, { idStatement: WO1 }] }))).message).toBe(MSG_ITEM_REPEATED)
    })
  })

  it('D6: entera con líneas cobradas, línea con la invoice entera cobrada y línea en otro cheque, con su motivo', async () => {
    await inRollback(async () => {
      const a = await start()
      const b = await start()
      await facade.changeItems(AW, a.id, { add: [{ idStatementInvRel: lines[WO1][0] }, { idStatement: WO2 }] })
      const e1 = await caught(facade.changeItems(AW, b.id, { add: [{ idStatement: WO1 }] }))
      expect(e1).toBeInstanceOf(ReconciliationConflictError)
      expect(e1.code).toBe('ITEMS_CHANGED')
      expect(e1.meta.items).toEqual([expect.objectContaining({ idStatement: WO1, reason: 'has_paid_lines' })])
      const e2 = await caught(facade.changeItems(AW, b.id, { add: [{ idStatementInvRel: lines[WO2][0] }] }))
      expect(e2.meta.items).toEqual([expect.objectContaining({ idStatementInvRel: lines[WO2][0], reason: 'paid_whole' })])
      const e3 = await caught(facade.changeItems(AW, b.id, { add: [{ idStatementInvRel: lines[WO1][0] }] }))
      expect(e3.meta.items).toEqual([expect.objectContaining({ reason: 'paid_other_check', checkNumber: a.checkNumber })])
      expect(await rowsOf(b.id)).toEqual([])
    })
  })

  it('D20: entera a líneas con una línea que falla no cambia nada', async () => {
    await inRollback(async () => {
      const a = await start()
      const b = await start()
      await facade.changeItems(AW, a.id, { add: [{ idStatementInvRel: lines[WO1][1] }] })
      await facade.changeItems(AW, b.id, { add: [{ idStatement: WO2 }] })
      const [whole] = await rowsOf(b.id)
      // Una línea de WO2 entra bien; la de WO1 ya está en el cheque a: todo o nada.
      const err = await caught(
        facade.changeItems(AW, b.id, { remove: [Number(whole.id)], add: [{ idStatementInvRel: lines[WO2][0] }, { idStatementInvRel: lines[WO1][1] }] }),
      )
      expect(err.code).toBe('ITEMS_CHANGED')
      expect((await rowsOf(b.id)).map((r) => Number(r.id_statement))).toEqual([WO2])
    })
  })

  it('otro dealer, otra empresa, la línea cuya invoice real es de otro dealer (D19) y la ponchada o la Generic mixta (P10)', async () => {
    await inRollback(async () => {
      const check = await start()
      const e1 = await caught(facade.changeItems(AW, check.id, { add: [{ idStatement: OTHER_DEALER_INV }] }))
      // Fuera del dealer del cheque: el mismo rechazo opaco que una invoice que no existe (review de código R2).
      expect(e1.meta.items).toEqual([{ idStatement: OTHER_DEALER_INV, idStatementInvRel: null, reason: 'other_dealer', invoiceNumber: null }])
      const e2 = await caught(facade.changeItems(AW, check.id, { add: [{ idStatement: FOREIGN_INV }] }))
      expect(e2.meta.items).toEqual([{ idStatement: FOREIGN_INV, idStatementInvRel: null, reason: 'other_dealer', invoiceNumber: null }])
      const [line]: Array<{ id: unknown }> = await db.query('SELECT id FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ? LIMIT 1', [OTHER_DEALER_INV])
      const e3 = await caught(facade.changeItems(AW, check.id, { add: [{ idStatementInvRel: Number(line.id) }] }))
      expect(e3.meta.items).toEqual([
        { idStatement: null, idStatementInvRel: Number(line.id), reason: 'line_removed', invoiceNumber: null, woNumber: null },
      ])
      expect((await caught(facade.changeItems(AW, check.id, { add: [{ idStatementInvRel: TTK_LINE }] }))).message).toBe(MSG_WHOLE_ONLY)
      const [mixed]: Array<{ id: unknown }> = await db.query(
        'SELECT id FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ? AND id_employee_work IS NULL LIMIT 1',
        [MIXED_GENERIC],
      )
      // La Generic mixta es de otro dealer (344): se rechaza opaca, sin decir si va solo entera (review de código R2). P10
      // dentro del dealer lo prueban la ponchada de la TTK de arriba y «review de código R4» (bajo el candado).
      const e4 = await caught(facade.changeItems(AW, check.id, { add: [{ idStatementInvRel: Number(mixed.id) }] }))
      expect(e4.meta.items).toEqual([
        { idStatement: null, idStatementInvRel: Number(mixed.id), reason: 'line_removed', invoiceNumber: null, woNumber: null },
      ])
      // La TTK y la Generic sin horas, enteras, sí.
      const ok = await facade.changeItems(AW, check.id, { add: [{ idStatement: TTK }, { idStatement: GEN }] })
      expect(ok.items).toBe(2)
      expect(await payStatusDiff([TTK, GEN])).toBe(0)
    })
  })

  it('el parcial 18025 no se abre ni se toca en PRO y sigue contando como cobro (D19, P3)', async () => {
    await expect(screen.detail(AW, PARTIAL)).rejects.toBeInstanceOf(NotFoundException)
    await expect(facade.changeItems(AW, PARTIAL, { add: [{ idStatement: IND }] })).rejects.toBeInstanceOf(NotFoundException)
    await expect(facade.delete(AW, PARTIAL)).rejects.toBeInstanceOf(NotFoundException)
    const [r]: Array<{ s: unknown }> = await other.query(
      'SELECT IS_STATEMENT_PARTIAL_OR_FULL_BILLED(bw.id_statement) AS s FROM BILLING_WO_REL bw WHERE bw.id_billing = ?',
      [PARTIAL],
    )
    expect(Number(r.s)).toBe(1)
  })

  it('D17: un Pending de otro autor sin «Edit/Delete Reconciliation» da 403; su autor sigue; Delete siempre lo pide', async () => {
    await inRollback(async () => {
      const check = await start()
      const operative: SrsContext = { ...AW, idUsuario: 1151, idRol: 107 }
      const rights = jest.spyOn(screen, 'rights').mockImplementation(async (ctx) => ({ idUsuario: ctx.idUsuario, canEditAny: false }))
      const access = jest.spyOn(screen, 'assertScreenAccess').mockResolvedValue()
      const scope = jest.spyOn(screen, 'assertDealerInScope').mockResolvedValue()
      try {
        await expect(facade.changeItems(operative, check.id, { add: [{ idStatement: IND }] })).rejects.toBeInstanceOf(ForbiddenException)
        const mine = await facade.changeItems(AW, check.id, { add: [{ idStatement: IND }] })
        expect(mine.items).toBe(1)
        await expect(facade.delete(AW, check.id)).rejects.toBeInstanceOf(ForbiddenException)
      } finally {
        rights.mockRestore()
        access.mockRestore()
        scope.mockRestore()
      }
    })
  })

  // ------------------------------------------------------------------ Complete (D22)

  it('Complete: sin ítems 400; con el Total cambiado 409 BALANCE_CHANGED con los valores actuales', async () => {
    await inRollback(async () => {
      const check = await start()
      expect((await caught(facade.complete(AW, check.id, { amount: 500, total: 0 }))).message).toBe(MSG_COMPLETE_EMPTY)
      const after = await facade.changeItems(AW, check.id, { add: [{ idStatement: IND }] })
      const err = await caught(facade.complete(AW, check.id, { amount: 500, total: 0 }))
      expect(err.code).toBe('BALANCE_CHANGED')
      expect(err.meta).toEqual({ amount: 500, total: after.total, balance: Math.round((500 - after.total) * 100) / 100 })
      expect((await facade.complete(AW, check.id, { amount: 500, total: after.total })).status).toBe(1)
    })
  })

  // ------------------------------------------------------------------ lectura (D10, D18, D21)

  it('D18: el cheque 10947 suma la línea a precio × cantidad, igual en la lista, el detalle y las filas', async () => {
    // Es de Diamond (empresa 70), que ya no trabaja con su dealer: se lee por el repositorio, sin el alcance de la pantalla.
    const detail = (await reads.findCheck(10947, 70))!
    const [x]: Array<{ legacy: unknown; extra: unknown }> = await other.query(
      `SELECT GET_TOTAL_BY_BILLING(10947) AS legacy,
              (SELECT SUM(isr.price * (IFNULL(isr.qty, 1) - 1)) FROM BILLING_WO_REL bw
                 JOIN INVOICE_STATEMENT_INV_REL r ON r.id = bw.id_statement_inv_rel
                 JOIN INVOICE i ON i.id = r.id_invoice AND i.estado = 1
                 JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id AND isr.id_service_invoice = r.id_invoice_service
                 JOIN INVOICE_STATEMENT s ON s.id = r.id_statement AND s.estado = 1
                WHERE bw.id_billing = 10947) AS extra`,
    )
    expect(Number(x.extra)).toBeGreaterThan(0)
    expect(detail.total).toBeCloseTo(Number(x.legacy) + Number(x.extra), 2)
    const list = await reads.list(
      { idDealerProvider: 70, idDealer: detail.idDealer, dateFrom: null, dateTo: null, checkNumber: detail.checkNumber, amount: null, total: null, status: null, notes: null },
      1,
      50,
    )
    expect(list.rows.find((r) => r.id === 10947)?.total).toBe(detail.total)
    expect(await reads.appliedTotal(10947)).toBe(detail.total)
    const items = await reads.items(10947, 70, 1, 200)
    expect(items.rows.reduce((sum, r) => sum + r.total, 0)).toBeCloseTo(detail.total, 2)
    void DIAMOND
  })

  it('D21: «Open invoices» no ofrece una Generic cobrada por todas sus líneas; la Generic mixta no se ofrece por línea', async () => {
    const open = await screen.openInvoices(AW, { idDealer: 290, q: 'MRNI2097', pageSize: 50 } as any)
    expect(open.results.map((r) => r.idStatement)).not.toContain(GEN_PAID_BY_LINES)
    const lines344 = await screen.openInvoiceLines(AW, MIXED_GENERIC, { idDealer: 344 } as any)
    expect(lines344.results).toEqual([])
  })

  it('«Open invoices» de 664: la búsqueda por WO deja la invoice en «solo líneas» y avisa la WO que falta', async () => {
    const [wo]: Array<{ wo: unknown }> = await other.query(
      'SELECT i.full_nro AS wo FROM INVOICE_STATEMENT_INV_REL r JOIN INVOICE i ON i.id = r.id_invoice WHERE r.id = ?',
      [lines[WO1][0]],
    )
    const res = await screen.openInvoices(AW, { idDealer: DEALER, wos: [String(wo.wo), 'NOPE-404'] } as any)
    const row = res.results.find((r) => r.idStatement === WO1)
    expect(row).toMatchObject({ linesOnly: true, wholeOnly: false, hasPaidLines: false })
    expect(res.missingWos).toEqual(['NOPE-404'])
    const shown = await screen.openInvoiceLines(AW, WO1, { idDealer: DEALER, wos: [String(wo.wo)] } as any)
    expect(shown.results.length).toBeGreaterThan(0)
    expect(shown.results.every((l) => l.woNumber === String(wo.wo) && l.state === 'open')).toBe(true)
  })

  it('«Open invoices» del cheque abierto: lo tildado sigue en la lista (entera tildada, por líneas a medias), como el mock', async () => {
    await inRollback(async () => {
      const check = await start()
      await facade.changeItems(AW, check.id, { add: [{ idStatement: WO1 }, { idStatementInvRel: lines[WO2][0] }] })
      const find = async (q: string, idBilling?: number) =>
        (await screen.openInvoices(AW, { idDealer: DEALER, q, ...(idBilling ? { idBilling } : {}) } as any)).results
      const [wholeRow] = await rowsOf(check.id)
      expect((await find(WO1_NRO, check.id)).find((r) => r.idStatement === WO1)).toMatchObject({
        inThisCheck: 'whole',
        idBillingWoRel: Number(wholeRow.id),
        open: 0,
      })
      expect((await find(WO2_NRO, check.id)).find((r) => r.idStatement === WO2)).toMatchObject({
        inThisCheck: 'lines',
        hasPaidLines: true,
        idBillingWoRel: null,
      })
      // Sin el cheque (otra pantalla, otro cheque), la entera cobrada ya no se ofrece.
      expect((await find(WO1_NRO)).find((r) => r.idStatement === WO1)).toBeUndefined()
      // Un cheque de otro dealer no se puede usar para ver estas invoices.
      const otherDealerCheck: Array<{ id: unknown }> = await db.query(
        'SELECT id FROM BILLING WHERE id_dealer_provider = ? AND id_dealer <> ? AND estado = 1 AND is_partial = 0 LIMIT 1',
        [PROV, DEALER],
      )
      expect(await caught(find(WO1_NRO, Number(otherDealerCheck[0].id)))).toBeInstanceOf(NotFoundException)
    })
  })

  it('«Open invoices» con el rango de la barra (plan v7): el período de la invoice adentro, como Invoices', async () => {
    const [inv]: Array<{ d: unknown; h: unknown }> = await other.query(
      'SELECT DATE_FORMAT(fecha_desde, "%Y-%m-%d") AS d, DATE_FORMAT(fecha_hasta, "%Y-%m-%d") AS h FROM INVOICE_STATEMENT WHERE id = ?',
      [WO1],
    )
    const ids = async (dateFrom: string, dateTo: string) =>
      (await screen.openInvoices(AW, { idDealer: DEALER, q: WO1_NRO, dateFrom, dateTo } as any)).results.map((r) => r.idStatement)
    expect(await ids(String(inv.d), String(inv.h))).toContain(WO1)
    // Un día de menos en cualquier punta deja la invoice afuera (la misma regla que Invoices: Date From ≥ y Date To ≤).
    const next = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    expect(await ids(next(String(inv.d)), String(inv.h))).not.toContain(WO1)
    expect(await ids('2026-01-01', '2026-01-31')).not.toContain(WO1)
  })

  it('«Hide $0 invoices» (plan ocultar-invoices-en-cero): la de $0 no sale, salvo apagado, buscando, con WO o ya en el cheque', async () => {
    // CPP50806: individual de 664, sin cobro, Total $0.00 y dos líneas (copia del 12/11).
    const ZERO = 617056
    const [zero]: Array<{ t: unknown }> = await other.query(
      'SELECT GET_TOTAL_BY_STATEMENT(s.id, s.discount, NULL, s.discount_type, NULL) AS t FROM INVOICE_STATEMENT s WHERE s.id = ?',
      [ZERO],
    )
    expect(Number(zero.t)).toBe(0)
    const zeroLines: Array<{ id: unknown; wo: unknown }> = await other.query(
      'SELECT r.id, i.full_nro AS wo FROM INVOICE_STATEMENT_INV_REL r JOIN INVOICE i ON i.id = r.id_invoice WHERE r.id_statement = ? ORDER BY r.id',
      [ZERO],
    )
    expect(zeroLines.length).toBe(2)
    // El universo de la lista (las dos condiciones de `openWhere`), acotado a las dos invoices para no paginar.
    const shown = async (patch: Partial<Parameters<ReconciliationRepository['openWhere']>[0]>, runner: { query: DataSource['query'] } = other) => {
      const where = reads.openWhere({ idDealerProvider: PROV, idDealer: DEALER, q: null, wos: [], readersEnabled: false, includeZero: false, ...patch })
      const rows: Array<{ id: unknown }> = await runner.query(
        `SELECT s.id FROM INVOICE_STATEMENT s WHERE ${where.sql} AND s.id IN (?, ?) ORDER BY s.id`,
        [...where.params, WO1, ZERO],
      )
      return rows.map((r) => Number(r.id))
    }
    expect(await shown({})).toEqual([WO1])
    expect(await shown({ includeZero: true })).toEqual([ZERO, WO1].sort((a, b) => a - b))
    expect(await shown({ q: 'CPP50806' })).toEqual([ZERO])
    expect(await shown({ wos: [String(zeroLines[0].wo)] })).toEqual([ZERO])
    // El servicio: sin el parámetro oculta (el valor efectivo es `false`); buscando su número sale; con WO no falta.
    const total = async (patch: Record<string, unknown>) => (await screen.openInvoices(AW, { idDealer: DEALER, ...patch } as any)).count
    expect(await total({})).toBeLessThan(await total({ includeZero: true }))
    expect((await screen.openInvoices(AW, { idDealer: DEALER, q: 'CPP50806' } as any)).results.map((r) => r.idStatement)).toContain(ZERO)
    expect((await screen.openInvoices(AW, { idDealer: DEALER, wos: [String(zeroLines[0].wo)] } as any)).missingWos).toEqual([])
    // Ya en el cheque cargado (una línea, review 1 G3): sigue saliendo con el switch prendido, para poder sacarla.
    await inRollback(async () => {
      const check = await start()
      await facade.changeItems(AW, check.id, { add: [{ idStatementInvRel: Number(zeroLines[0].id) }] })
      expect(await shown({ idBilling: check.id }, db)).toEqual([ZERO, WO1].sort((a, b) => a - b))
      expect(await shown({}, db)).toEqual([WO1])
    })
  })

  // ------------------------------------------------------------------ transacciones reales

  it('dos cheques cobran la misma línea a la vez: uno pasa y el otro da 409, nunca las dos', async () => {
    const a = await start()
    const b = await start()
    created.add(a.id)
    created.add(b.id)
    track(WO1)
    const line = lines[WO1][5]
    const results = await Promise.allSettled([
      facade.changeItems(AW, a.id, { add: [{ idStatementInvRel: line }] }),
      facade.changeItems(AW, b.id, { add: [{ idStatementInvRel: line }] }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toBeInstanceOf(ReconciliationConflictError)
    const [n]: Array<{ c: unknown }> = await other.query(
      `SELECT COUNT(*) AS c FROM BILLING_WO_REL bw JOIN BILLING b ON b.id = bw.id_billing AND b.estado = 1
        WHERE bw.id_statement_inv_rel = ?`,
      [line],
    )
    expect(Number(n.c)).toBe(1)
    expect(await payStatusDiff([WO1], other)).toBe(0)
  })

  it('dos personas con el mismo cheque: una agrega y la otra saca otra fila, y no se pisan', async () => {
    const check = await start()
    created.add(check.id)
    track(WO1)
    await facade.changeItems(AW, check.id, { add: [{ idStatementInvRel: lines[WO1][7] }] })
    const [first] = (await other.query('SELECT id FROM BILLING_WO_REL WHERE id_billing = ?', [check.id])) as Array<{ id: unknown }>
    await Promise.all([
      facade.changeItems(AW, check.id, { add: [{ idStatementInvRel: lines[WO1][8] }] }),
      facade.changeItems(AW, check.id, { remove: [Number(first.id)] }),
    ])
    const rows: Array<{ r: unknown }> = await other.query('SELECT id_statement_inv_rel AS r FROM BILLING_WO_REL WHERE id_billing = ?', [check.id])
    expect(rows.map((r) => Number(r.r))).toEqual([lines[WO1][8]])
  })

  it('Delete mientras otra sesión agrega: lo agregado también se borra, queda en el log y la invoice vuelve a impaga', async () => {
    const check = await start()
    created.add(check.id)
    track(WO2)
    await facade.changeItems(AW, check.id, { add: [{ idStatementInvRel: lines[WO2][3] }] })
    const results = await Promise.allSettled([
      facade.changeItems(AW, check.id, { add: [{ idStatementInvRel: lines[WO2][4] }] }),
      facade.delete(AW, check.id),
    ])
    expect(results[1].status).toBe('fulfilled')
    const left: Array<{ c: unknown }> = await other.query('SELECT COUNT(*) AS c FROM BILLING_WO_REL WHERE id_billing = ?', [check.id])
    expect(Number(left[0].c)).toBe(0)
    const [b]: Array<{ e: unknown }> = await other.query('SELECT estado AS e FROM BILLING WHERE id = ?', [check.id])
    expect(Number(b.e)).toBe(0)
    const logs: Array<{ j: string }> = await other.query("SELECT desc_json AS j FROM LOG_CHANGE WHERE id_billing = ? AND desc_cambio LIKE 'Check deleted%'", [check.id])
    const removed = logs.flatMap((l) => JSON.parse(l.j).items.map((i: { idStatementInvRel: number }) => i.idStatementInvRel))
    const added = results[0].status === 'fulfilled' ? [lines[WO2][3], lines[WO2][4]] : [lines[WO2][3]]
    expect(removed.sort()).toEqual(added.sort())
    const [st]: Array<{ s: unknown }> = await other.query('SELECT payment_status AS s FROM INVOICE_STATEMENT_PAY_STATUS WHERE id_statement = ?', [WO2])
    expect(Number(st.s)).toBe(0)
    await expect(facade.changeItems(AW, check.id, { add: [{ idStatement: WO2 }] })).rejects.toBeInstanceOf(NotFoundException)
  })

  it('borrar el cheque 22341 (9.982 filas): lo logueado coincide fila por fila; después se devuelve como estaba', async () => {
    const BIG = 22341
    const before: Array<Record<string, unknown>> = await other.query(
      'SELECT id, id_statement, id_statement_inv_rel, nro_billed FROM BILLING_WO_REL WHERE id_billing = ? ORDER BY id',
      [BIG],
    )
    const [chk]: Array<{ estado: unknown }> = await other.query('SELECT estado FROM BILLING WHERE id = ?', [BIG])
    expect(Number(chk.estado)).toBe(1)
    expect(before.length).toBe(9982)
    const invoices: Array<{ sid: unknown }> = await other.query(
      `SELECT DISTINCT COALESCE(bw.id_statement, r.id_statement) AS sid FROM BILLING_WO_REL bw
         LEFT JOIN INVOICE_STATEMENT_INV_REL r ON r.id = bw.id_statement_inv_rel WHERE bw.id_billing = ?`,
      [BIG],
    )
    const sids = invoices.map((r) => Number(r.sid))
    try {
      const res = await facade.delete(GC, BIG)
      expect(res.items).toBe(9982)
      const logs: Array<{ c: string; j: string }> = await other.query(
        'SELECT desc_cambio AS c, desc_json AS j FROM LOG_CHANGE WHERE id_billing = ? AND id > ? ORDER BY id',
        [BIG, maxLogBefore],
      )
      expect(logs.length).toBeGreaterThan(1)
      expect(logs.every((l) => Buffer.byteLength(l.j, 'utf8') <= LOG_JSON_MAX_BYTES)).toBe(true)
      expect(logs[0].c).toBe(`Check deleted (part 1 of ${logs.length})`)
      const logged = logs.flatMap((l) => JSON.parse(l.j).items)
      expect(logged.map((i: { id: number; idStatement: number | null; idStatementInvRel: number | null; nroBilled: number }) => [i.id, i.idStatement, i.idStatementInvRel, i.nroBilled])).toEqual(
        before.map((r) => [Number(r.id), r.id_statement == null ? null : Number(r.id_statement), r.id_statement_inv_rel == null ? null : Number(r.id_statement_inv_rel), Number(r.nro_billed)]),
      )
      expect(await payStatusDiff(sids.slice(0, 500), other)).toBe(0)
    } finally {
      // Devolver el cheque como estaba: las mismas filas con sus ids, activo, sin el log de la prueba, y su estado.
      const [now]: Array<{ c: unknown }> = await other.query('SELECT COUNT(*) AS c FROM BILLING_WO_REL WHERE id_billing = ?', [BIG])
      if (Number(now.c) === 0) {
        for (let i = 0; i < before.length; i += 500) {
          const chunk = before.slice(i, i + 500)
          await other.query(
            `INSERT INTO BILLING_WO_REL (id, id_billing, id_statement, id_statement_inv_rel, nro_billed) VALUES ${chunk.map(() => '(?, ?, ?, ?, ?)').join(', ')}`,
            chunk.flatMap((r) => [r.id, BIG, r.id_statement, r.id_statement_inv_rel, r.nro_billed]),
          )
        }
      }
      await other.query('UPDATE BILLING SET estado = 1 WHERE id = ?', [BIG])
      await other.query('DELETE FROM LOG_CHANGE WHERE id_billing = ? AND id > ?', [BIG, maxLogBefore])
      for (let i = 0; i < sids.length; i += 200) await runInTransaction(() => writer.refreshBatchTx(sids.slice(i, i + 200), []))
      sids.forEach((sid) => touchedInvoices.add(sid))
      created.delete(BIG)
      const ids = before.map((r) => Number(r.id))
      for (let i = 0; i < ids.length; i += 1000) {
        const chunk = ids.slice(i, i + 1000)
        const rels = before.slice(i, i + 1000).map((r) => r.id_statement_inv_rel).filter((v) => v != null)
        await other.query(
          `DELETE FROM PAY_STATUS_PENDING WHERE id > ? AND (id_billing = ?
              ${rels.length ? `OR id_statement_inv_rel IN (${rels.map(() => '?').join(',')})` : ''})`,
          [maxPendingBefore, BIG, ...rels],
        )
        void chunk
      }
    }
    const [after]: Array<{ c: unknown; t: unknown }> = await other.query('SELECT COUNT(*) AS c FROM BILLING_WO_REL WHERE id_billing = ?', [BIG])
    expect(Number(after.c)).toBe(9982)
  })

  it('§11.8: ninguna línea queda en dos cheques activos', async () => {
    const rows = await other.query(
      `SELECT bw.id_statement_inv_rel FROM BILLING_WO_REL bw
         JOIN BILLING b ON b.id = bw.id_billing AND b.estado = 1
        WHERE bw.id_statement_inv_rel IS NOT NULL
        GROUP BY 1 HAVING COUNT(DISTINCT bw.id_billing) > 1`,
    )
    expect(rows).toEqual([])
  })

  it('un ítem con invoice y línea a la vez sale 400 antes de tocar nada', async () => {
    await inRollback(async () => {
      const check = await start()
      await expect(facade.changeItems(AW, check.id, { add: [{ idStatement: WO1, idStatementInvRel: lines[WO1][0] }] })).rejects.toBeInstanceOf(BadRequestException)
      expect(await rowsOf(check.id)).toEqual([])
    })
  })

  it('review de código R2: una invoice o una línea fuera del dealer del cheque se rechaza igual que una que no existe, sin datos', async () => {
    const rules = moduleRef.get(ReconciliationRulesRepository)
    // 234897 (NPP20110) es del dealer 665; el cheque es del 86. 999999999 no existe.
    const whole = await rules.revalidateWhole([234897, 999999999], PROV, 86, [])
    expect(whole).toEqual([
      { idStatement: 234897, idStatementInvRel: null, reason: 'other_dealer', invoiceNumber: null },
      { idStatement: 999999999, idStatementInvRel: null, reason: 'other_dealer', invoiceNumber: null },
    ])
    // 1895327 es una línea de 234897; 2147483000 no existe.
    const lines = await rules.revalidateLines([1895327, 2147483000], PROV, 86, [])
    expect(lines).toEqual([
      { idStatement: null, idStatementInvRel: 1895327, reason: 'line_removed', invoiceNumber: null, woNumber: null },
      { idStatement: null, idStatementInvRel: 2147483000, reason: 'line_removed', invoiceNumber: null, woNumber: null },
    ])
    expect(await rules.incomingLines([1895327], PROV, 86)).toEqual([])
    expect(await rules.inScopeStatements([234897], PROV, 86)).toEqual([])
    expect(await rules.inScopeStatements([234897], PROV, 665)).toEqual([234897])
  })

  it('review de código R4: con el candado tomado, la línea libre de una Generic con ponchadas con importe se rechaza (whole_only)', async () => {
    const rules = moduleRef.get(ReconciliationRulesRepository)
    // 517675, dealer 628: una línea libre (3435942) y 36 ponchadas con importe.
    const rejected = await rules.revalidateLines([3435942], PROV, 628, [])
    expect(rejected.map((r) => r.reason)).toEqual(['whole_only'])
  })
})
