import type { SrsContext } from '../auth/srs-auth-context.service'
import type { ExpenseListFilter } from '../expenses/expense-list-filter'
import type { PayrollPeriod } from '../payroll/snapshot/payroll-snapshot.types'
import type { ClosingScope, MonthlyClosingDto } from './dto/monthly-closing.dto'
import { MonthlyClosingService } from './service/monthly-closing.service'

/**
 * plans/plan-monthly-closing-quincena T4 (h), D3: una expense Piecework con el ticket del 11/28 y su WO del 11/05
 * (quincena 10/31–11/15). Con quincenas cuenta en la quincena de su WO, donde su piecework sale de Payroll; la otra
 * quincena no la ve; las dos juntas dan $100 (no $200) y lo mismo que el mes. Sin base: cada repositorio es un doble
 * que filtra por fecha como su SQL (el ticket por `ticket_date`, la WO por `pw.work_date`).
 */

const PROVIDER = 79
const DEALER = 744
const TINTER = 5439
const ctx: SrsContext = { idUsuario: 76, idUsuarioRolrel: null, idRol: 2, idDealerProvider: PROVIDER, isUserDealer: false, isActive: true }

const PERIODS: PayrollPeriod[] = [
  { desde: '2026-10-16', hasta: '2026-10-30' },
  { desde: '2026-10-31', hasta: '2026-11-15' },
  { desde: '2026-11-16', hasta: '2026-11-30' },
  { desde: '2026-12-01', hasta: '2026-12-15' },
]
const Q1 = '2026-10-31'
const Q2 = '2026-11-16'

const TICKET = '2026-11-28'
const WORK = '2026-11-05'
const AMOUNT = 100
const inRange = (d: string, from: string, to: string) => d >= from && d <= to

function build() {
  const line = {
    id: 1,
    ticketDate: TICKET,
    dealerId: DEALER,
    dealer: 'AutoNation Nissan Miami',
    vendor: 'Tinter',
    category: 'Piecework',
    amount: AMOUNT.toFixed(2),
    notes: '',
  }
  const expenses = {
    // La expense es Piecework y de la categoría «Piecework»: no entra con `type: 'regular'` ni con la categoría del tint.
    amountsByDealer: async (f: ExpenseListFilter) =>
      f.type === 'regular' || f.categoryNameIs || !inRange(TICKET, f.from, f.to)
        ? []
        : [{ dealerId: DEALER, dealer: line.dealer, total: line.amount, accidentTotal: '0.00' }],
    linesForRange: async (f: ExpenseListFilter) =>
      f.type === 'regular' || f.categoryNameIs || !inRange(TICKET, f.from, f.to) ? [] : [line],
    pieceworkServiceLines: async (f: ExpenseListFilter) => (inRange(TICKET, f.from, f.to) ? [line] : []),
    pieceworkLinesByWorkDate: async (f: ExpenseListFilter) => (inRange(WORK, f.from, f.to) ? [line] : []),
    payrollDeductionRows: async () => [],
    pieceworkInExpenses: async (_p: number, desde: string, hasta: string) =>
      inRange(WORK, desde, hasta) ? [{ idDealer: DEALER, idUsuario: TINTER, workDate: WORK, amount: AMOUNT, payrollTax: 0 }] : [],
  }
  const payroll = {
    // El snapshot: el piecework de la WO cuenta en Payroll en su quincena.
    amountsByDealerPeriodType: async (_f: unknown, desdes: string[]) =>
      desdes.includes(Q1) ? [{ idDealer: DEALER, periodoDesde: Q1, idPaymentType: 2, concepto: 'Piecework', monto: AMOUNT, tax: 0 }] : [],
    amountsByDealerEmployeeForPeriods: async () => [],
    periodCoverage: async (_p: number, desdes: string[]) =>
      new Map(desdes.map((d) => [d, (PERIODS.find((p) => p.desde === d) as PayrollPeriod).hasta])),
    dealerNames: async (_p: number, ids: number[]) => new Map(ids.map((id) => [id, line.dealer])),
  }
  const payrollSource = {
    getProvider: async () => ({ idContratista: PROVIDER, paymentMethod: 2, firstDayWeek: 0, payrollTaxPct: 0 }),
    getPeriods: async (_p: unknown, desde: string, hasta: string) => PERIODS.filter((p) => p.hasta >= desde && p.desde <= hasta),
    nonTintPieceworkRows: async () => [],
  }
  const billing = {
    incomeByDealerForRange: async () => new Map(),
    incomeLinesForRange: async () => [],
    removedDealersOfProvider: async () => [],
  }
  const usuarios = { idsWithRoleNameLike: async () => [TINTER], employeeCardsByIds: async () => [] }
  const ok = { assertRolAccion: async () => undefined, isExternalSession: async () => false, assertCompanyModule: async () => undefined }
  return new MonthlyClosingService(
    ok as never,
    billing as never,
    payroll as never,
    payrollSource as never,
    expenses as never,
    usuarios as never,
    ok as never,
    {} as never,
  )
}

describe.each(['all', 'tint'] as ClosingScope[])('D3 en %s: la expense Piecework va a la quincena de su WO', (scope) => {
  const service = build()
  const row = (d: MonthlyClosingDto) => d.rows.find((r) => r.dealerId === DEALER)
  const ask = (q: { month?: string; payPeriods?: string }) => service.getSummary(ctx, { ...q, idDealer: String(DEALER), scope })

  it('la quincena de la WO: Payroll −$100 y Expenses +$100, en la misma', async () => {
    const d = await ask({ payPeriods: Q1 })
    expect(d.month).toBeNull()
    expect(row(d)).toMatchObject({ payroll: 0, expenses: AMOUNT })
  })

  it('la quincena del ticket no la ve', async () => {
    const d = await ask({ payPeriods: Q2 })
    expect(row(d)).toBeUndefined()
    expect(d.total).toMatchObject({ payroll: 0, expenses: 0 })
  })

  it('las dos juntas dan $100, igual que el mes', async () => {
    const both = await ask({ payPeriods: `${Q2},${Q1}` })
    const month = await ask({ month: '2026-11' })
    expect(row(both)).toMatchObject({ payroll: 0, expenses: AMOUNT })
    expect(row(month)).toMatchObject({ payroll: 0, expenses: AMOUNT })
    expect(both.total).toMatchObject({ income: month.total.income, payroll: month.total.payroll, expenses: month.total.expenses })
    expect(both.periods.map((p) => p.desde)).toEqual([Q1, Q2])
  })

  it('la línea de Expenses dice su quincena (la de la WO) y la fecha del ticket; con el mes, sin quincena', async () => {
    const prepare = (q: object) => (service as any).prepare(ctx, { ...q, idDealer: String(DEALER), scope }, String(DEALER))
    const [byPeriod] = await service.expenseLines(await prepare({ payPeriods: `${Q1},${Q2}` }))
    expect(byPeriod).toMatchObject({ date: TICKET, periodDesde: Q1, periodHasta: '2026-11-15', cents: AMOUNT * 100 })
    const [byMonth] = await service.expenseLines(await prepare({ month: '2026-11' }))
    expect(byMonth).toMatchObject({ date: TICKET, periodDesde: null, periodHasta: null, cents: AMOUNT * 100 })
  })

  it('una quincena que no es de la empresa: 400', async () => {
    await expect(ask({ payPeriods: '2026-11-01' })).rejects.toMatchObject({ response: { message: 'Choose valid pay periods.' } })
  })
})
