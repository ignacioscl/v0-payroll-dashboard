/**
 * «By pay period» (plans/plan-monthly-closing-quincena T4) contra la copia local de PROD del 04/12
 * (`srssui5_srs_20261204` en 127.0.0.1:3307), Auto Wax. Solo lecturas. Se salta solo, con aviso, si la base no es
 * esa copia. Con el mes, los números de hoy los siguen controlando window-tint-closing-tinteros-integration.spec.ts y
 * monthly-closing-integration.spec.ts (a).
 */
import 'dotenv/config'
import { PassThrough } from 'stream'
import ExcelJS from 'exceljs'
import type { Response } from 'express'
import { BadRequestException } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { Test, TestingModule } from '@nestjs/testing'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { addTransactionalDataSource, initializeTransactionalContext } from 'typeorm-transactional'

import configuration from 'src/configuration'
import { dataSourceOptions } from 'src/typeorm.config'
import { SRS_CONNECTION, srsDataSourceOptions } from 'src/srs/srs.datasource'
import { SrsContext } from 'src/srs/auth/srs-auth-context.service'
import { SrsPermissionRepository } from 'src/srs/auth/srs-permission.repository'
import { ExpenseReportRepository } from 'src/srs/expenses/repository/expense-report.repository'
import type { ClosingScope, MonthlyClosingDto } from './dto/monthly-closing.dto'
import { SrsMonthlyClosingModule } from './monthly-closing.module'
import { MONTHLY_CLOSING_PAY_PERIOD_RULE } from './monthly-closing-pay-period-rule'
import { MonthlyClosingService } from './service/monthly-closing.service'
import { toCents } from './monthly-closing-math'

const LOCAL_COPY = 'srssui5_srs_20261204'
const ready = process.env.DB_DATABASE === LOCAL_COPY && process.env.DB_PORT === '3307'
if (!ready) {
  console.warn(`SKIPPED monthly-closing-pay-periods-integration.spec.ts: la base no es la copia local ${LOCAL_COPY} en 127.0.0.1:3307`)
}
const describeIf = ready ? describe : describe.skip

const PROVIDER = 79 // Auto Wax
const ADMIN_USER = 76 // Admin Company de Auto Wax
const RESTRICTED_USER = 4972 // ve 408, no ve 86
const DEALER_728 = 728 // la Generic KNN492 de noviembre: el caso que se separa de una consulta del rango entero
const admin: SrsContext = { idUsuario: ADMIN_USER, idUsuarioRolrel: null, idRol: 2, idDealerProvider: PROVIDER, isUserDealer: false, isActive: true }

/** Quincenas de Auto Wax en esta copia (TTK_DATE_GROUP_REPORT). */
const OCT_2 = '2026-10-16' // 10/16–10/30
const NOV_1 = '2026-10-31' // 10/31–11/15
const NOV_2 = '2026-11-16' // 11/16–11/30
const SEP_2 = '2026-09-16' // 09/16–09/30

const LONG = 600_000

function fakeResponse(): { res: Response; buffer: () => Buffer; headers: Record<string, string> } {
  const chunks: Buffer[] = []
  const headers: Record<string, string> = {}
  const stream = new PassThrough()
  stream.on('data', (c: Buffer) => chunks.push(Buffer.from(c)))
  const res = Object.assign(stream, { setHeader: (k: string, v: string) => (headers[k] = v) })
  return { res: res as unknown as Response, buffer: () => Buffer.concat(chunks), headers }
}

let sharedModule: Promise<TestingModule> | null = null
function compileClosingModule(): Promise<TestingModule> {
  sharedModule ??= (async () => {
    initializeTransactionalContext()
    return Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ load: [configuration], isGlobal: true }),
        TypeOrmModule.forRootAsync({
          useFactory: () => dataSourceOptions,
          dataSourceFactory: async (options) => addTransactionalDataSource(new DataSource(options ?? dataSourceOptions)),
        }),
        TypeOrmModule.forRootAsync({ name: SRS_CONNECTION, useFactory: () => srsDataSourceOptions }),
        SrsMonthlyClosingModule,
      ],
    })
      .overrideProvider(SrsPermissionRepository)
      .useValue({ userHasRolAccion: async () => true, assertRolAccion: async () => undefined, isExternalSession: async () => false })
      .compile()
  })()
  return sharedModule
}
afterAll(async () => {
  await (await sharedModule)?.close()
})

/** Centavos por dealer de una columna (sin «Without dealer»). */
function byDealer(d: MonthlyClosingDto, key: 'income' | 'payroll' | 'expenses'): Map<number, number> {
  return new Map(d.rows.map((r) => [r.dealerId, toCents(r[key])]))
}

/** La suma de varios mapas de centavos, sin ceros. */
function addMaps(...maps: Map<number, number>[]): Map<number, number> {
  const out = new Map<number, number>()
  for (const m of maps) for (const [k, v] of m) out.set(k, (out.get(k) ?? 0) + v)
  for (const [k, v] of out) if (v === 0) out.delete(k)
  return out
}
const noZeros = (m: Map<number, number>) => new Map([...m].filter(([, v]) => v !== 0))
const sorted = (m: Map<number, number>) => [...m].sort((a, b) => a[0] - b[0])

describeIf('Monthly Closing «By pay period» — contra la copia local (solo lectura)', () => {
  let srs: DataSource
  let service: MonthlyClosingService
  let expenses: ExpenseReportRepository
  let allDealers: string
  const cache = new Map<string, Promise<MonthlyClosingDto>>()

  const summary = (scope: ClosingScope, sel: { month?: string; payPeriods?: string }) => {
    const key = `${scope}|${sel.month ?? ''}|${sel.payPeriods ?? ''}`
    let p = cache.get(key)
    if (!p) {
      p = service.getSummary(admin, { ...sel, idDealer: allDealers, scope })
      cache.set(key, p)
    }
    return p
  }

  beforeAll(async () => {
    const moduleRef = await compileClosingModule()
    srs = moduleRef.get(`${SRS_CONNECTION}DataSource`) as DataSource
    service = moduleRef.get(MonthlyClosingService)
    expenses = moduleRef.get(ExpenseReportRepository, { strict: false })
    const rows: { id: number }[] = await srs.query(
      `SELECT c.id FROM CONTRATISTA c WHERE c.estado = 1 AND c.tipo_empresa = 1
         AND EXISTS (SELECT 1 FROM DEALER_REL dr WHERE dr.id_dealer_customer = c.id AND dr.id_dealer_provider = ?)
       ORDER BY c.id`,
      [PROVIDER],
    )
    allDealers = rows.map((r) => r.id).join(',')
  }, LONG)

  it(
    '(g) la lista: de la más nueva a la más vieja, sin repetidos, desde 2020-01, con las del mes en curso',
    async () => {
      const list = await service.getPayPeriods(admin, 'all')
      expect(list.length).toBeGreaterThan(150)
      expect(new Set(list.map((p) => p.desde)).size).toBe(list.length)
      for (let i = 1; i < list.length; i++) expect(list[i - 1].desde > list[i].desde).toBe(true)
      expect(list[list.length - 1].hasta >= '2020-01-01').toBe(true)
      expect(list[list.length - 1].hasta <= '2020-01-31').toBe(true)
      // Hoy (diciembre o después en NY) la primera de la lista termina en el mes en curso.
      const nyMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit' }).format(new Date())
      expect(list[0].hasta.slice(0, 7)).toBe(nyMonth)
      expect(list.find((p) => p.desde === NOV_1)).toEqual({ desde: NOV_1, hasta: '2026-11-15' })
      expect(await service.getPayPeriods(admin, 'tint')).toEqual(list)
    },
    LONG,
  )

  it(
    '(g) la validación acepta las quincenas del mes en curso y rechaza una que termina el mes siguiente',
    async () => {
      const list = await service.getPayPeriods(admin, 'all')
      const current = list[0]
      const prepare = (payPeriods: string) =>
        (service as any).prepare(admin, { payPeriods, idDealer: allDealers, scope: 'all' }, allDealers)
      await expect(prepare(current.desde)).resolves.toMatchObject({ payPeriods: [current] })
      const next = await srs.query(
        `SELECT DATE_FORMAT(TTK_DATE_GROUP_REPORT(DATE_ADD(?, INTERVAL 1 DAY), ?, 1), '%Y-%m-%d') AS desde`,
        [current.hasta, PROVIDER],
      )
      await expect(prepare(String(next[0].desde))).rejects.toBeInstanceOf(BadRequestException)
      await expect(prepare('2019-12-16')).rejects.toBeInstanceOf(BadRequestException)
      await expect(prepare('2026-11-01')).rejects.toBeInstanceOf(BadRequestException)
    },
    LONG,
  )

  it.each(['all', 'tint'] as ClosingScope[])(
    '(b) %s: las dos quincenas de noviembre dan el mismo Payroll que el mes, dealer por dealer',
    async (scope) => {
      const [month, both] = await Promise.all([
        summary(scope, { month: '2026-11' }),
        summary(scope, { payPeriods: `${NOV_1},${NOV_2}` }),
      ])
      expect(both.month).toBeNull()
      expect(both.periods.map((p) => p.desde)).toEqual(month.periods.map((p) => p.desde))
      expect(sorted(noZeros(byDealer(both, 'payroll')))).toEqual(sorted(noZeros(byDealer(month, 'payroll'))))
      expect(toCents(both.total.payroll)).toBe(toCents(month.total.payroll))
      expect(both.withoutDealer?.payroll).toBe(month.withoutDealer?.payroll)
    },
    LONG,
  )

  it(
    '(c) dos quincenas seguidas = la suma al centavo de cada una sola (Income, Expenses y Total), con el dealer 728',
    async () => {
      const [q1, q2, both] = await Promise.all([
        summary('all', { payPeriods: NOV_1 }),
        summary('all', { payPeriods: NOV_2 }),
        summary('all', { payPeriods: `${NOV_1},${NOV_2}` }),
      ])
      for (const key of ['income', 'payroll', 'expenses'] as const) {
        expect(sorted(noZeros(byDealer(both, key)))).toEqual(sorted(addMaps(byDealer(q1, key), byDealer(q2, key))))
        expect(toCents(both.total[key])).toBe(toCents(q1.total[key]) + toCents(q2.total[key]))
      }
      const d728 = (d: MonthlyClosingDto) => toCents(d.rows.find((r) => r.dealerId === DEALER_728)?.income ?? 0)
      expect(d728(both)).toBe(d728(q1) + d728(q2))
      expect(d728(both)).toBeGreaterThan(0)
    },
    LONG,
  )

  it.each(['all', 'tint'] as ClosingScope[])(
    '(d) %s: dos salteadas dan la suma de cada una sola, dealer por dealer y en el Total',
    async (scope) => {
      const [a, b, both] = await Promise.all([
        summary(scope, { payPeriods: SEP_2 }),
        summary(scope, { payPeriods: NOV_2 }),
        summary(scope, { payPeriods: `${NOV_2},${SEP_2}` }),
      ])
      for (const key of ['income', 'payroll', 'expenses'] as const) {
        expect(sorted(noZeros(byDealer(both, key)))).toEqual(sorted(addMaps(byDealer(a, key), byDealer(b, key))))
        expect(toCents(both.total[key])).toBe(toCents(a.total[key]) + toCents(b.total[key]))
      }
      expect(toCents(both.total.profit)).toBe(toCents(a.total.profit) + toCents(b.total.profit))
    },
    LONG,
  )

  it.each(['all', 'tint'] as ClosingScope[])(
    '(e) %s: el detalle de un dealer suma lo mismo que su fila, con quincenas',
    async (scope) => {
      const sel = { payPeriods: `${OCT_2},${NOV_1}` }
      const s = await summary(scope, sel)
      const top = [...s.rows].sort((x, y) => y.income - x.income)[0]
      const d = await service.getDealer(admin, top.dealerId, { ...sel, idDealer: allDealers, scope })
      const sum = (xs: { amount?: number; total?: number }[]) => xs.reduce((t, x) => t + toCents(x.amount ?? x.total ?? 0), 0)
      expect(sum(d.income)).toBe(toCents(top.income))
      expect(sum(d.payroll)).toBe(toCents(top.payroll))
      expect(sum(d.expenses)).toBe(toCents(top.expenses))
      for (const e of d.expenses) expect([OCT_2, NOV_1]).toContain(e.periodDesde)
      // Con el mes, las líneas de Expenses no traen quincena.
      const m = await service.getDealer(admin, top.dealerId, { month: '2026-11', idDealer: allDealers, scope })
      for (const e of m.expenses) expect(e.periodDesde).toBeNull()
    },
    LONG,
  )

  it(
    '(f) el Excel con quincenas: Report Info, la columna «Pay period» de Expenses y el nombre',
    async () => {
      const seguidas = fakeResponse()
      await service.export(admin, { payPeriods: `${NOV_1},${OCT_2}`, idDealer: allDealers, scope: 'all' }, seguidas.res)
      expect(seguidas.headers['Content-Disposition']).toContain('Monthly Closing 10-16-2026 to 11-15-2026')
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.load(seguidas.buffer())
      const info = wb.getWorksheet('Report Info')
      const fields = new Map<string, string>()
      info?.eachRow((row) => fields.set(String(row.getCell(1).value), String(row.getCell(2).value)))
      expect(fields.has('Month')).toBe(false)
      expect(fields.get('By pay period')).toBe(MONTHLY_CLOSING_PAY_PERIOD_RULE)
      expect(fields.get('Pay periods')).toMatch(/^10\/16\/2026 – 10\/30\/2026.*, 10\/31\/2026 – 11\/15\/2026/)
      const exp = wb.getWorksheet('Expenses')
      expect((exp?.getRow(2).values as unknown[]).slice(1, 3)).toEqual(['Pay period', 'Date'])

      const salteadas = fakeResponse()
      await service.export(admin, { payPeriods: `${SEP_2},${NOV_2},${OCT_2}`, idDealer: allDealers, scope: 'tint' }, salteadas.res)
      expect(salteadas.headers['Content-Disposition']).toContain('Window Tint Closing 3 pay periods')

      const mes = fakeResponse()
      await service.export(admin, { month: '2026-11', idDealer: allDealers, scope: 'all' }, mes.res)
      expect(mes.headers['Content-Disposition']).toContain('Monthly Closing 11-2026')
      const wbm = new ExcelJS.Workbook()
      await wbm.xlsx.load(mes.buffer())
      expect((wbm.getWorksheet('Expenses')?.getRow(2).values as unknown[])[1]).toBe('Date')
    },
    LONG,
  )

  it(
    '(i) pieceworkLinesByWorkDate corre y respeta empresa y dealers',
    async () => {
      const base = {
        idDealerProvider: PROVIDER,
        idUsuario: ADMIN_USER,
        skipDealerRestriction: true,
        dealerIds: allDealers.split(',').map(Number),
        includeRemovedDealers: false,
        from: '2026-01-01',
        to: '2026-12-31',
        deleted: false,
      }
      // Cuenta independiente: las filas de piecework activas de la empresa en el año, por dealer de la WO.
      const indep: { n: number }[] = await srs.query(
        `SELECT COUNT(DISTINCT pw.id_expense, pw.id_dealer) AS n
           FROM EXP_EXPENSE_PIECEWORK_WO pw JOIN EXP_EXPENSE e ON e.id = pw.id_expense AND e.estado = 1 AND e.id_detailer = ?
          WHERE pw.deleted_at IS NULL AND pw.work_date BETWEEN ? AND ?`,
        [PROVIDER, base.from, base.to],
      )
      const all = await expenses.pieceworkLinesByWorkDate(base)
      expect(all).toHaveLength(Number(indep[0].n))
      // Otra empresa con los mismos dealers no ve nada; un usuario restringido, solo sus dealers.
      expect(await expenses.pieceworkLinesByWorkDate({ ...base, idDealerProvider: 188 })).toEqual([])
      const restricted = await expenses.pieceworkLinesByWorkDate({ ...base, idUsuario: RESTRICTED_USER, skipDealerRestriction: false })
      for (const l of restricted) expect(all.some((a) => a.dealerId === l.dealerId)).toBe(true)
      expect(await expenses.pieceworkLinesByWorkDate(base, { employeeIds: [] })).toEqual([])
    },
    LONG,
  )
})
