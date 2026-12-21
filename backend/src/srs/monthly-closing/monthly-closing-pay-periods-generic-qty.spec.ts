import type { SrsContext } from '../auth/srs-auth-context.service'
import type { SrsKpiFilter } from '../shared/kpi/srs-kpi-filter'
import type { PayrollPeriod } from '../payroll/snapshot/payroll-snapshot.types'
import { genericQtyOnceAcrossRanges, groupClosingByService } from './monthly-closing-math'
import { MonthlyClosingService } from './service/monthly-closing.service'

/**
 * plans/plan-monthly-closing-quincena, CODE-review G1: una línea libre de Window Tint de una Generic del 11/15 al 11/16,
 * Qty 2 y $100, cruza las quincenas 10/31–11/15 y 11/16–11/30. La consulta de cada quincena la devuelve con su parte
 * del importe y la Qty entera. Por mes, por una quincena o por las dos, Vehicles cuenta 2 y el importe suma $100.
 */

const DEALER = 744
const ctx: SrsContext = { idUsuario: 76, idUsuarioRolrel: null, idRol: 2, idDealerProvider: 79, isUserDealer: false, isActive: true }
const PERIODS: PayrollPeriod[] = [
  { desde: '2026-10-31', hasta: '2026-11-15' },
  { desde: '2026-11-16', hasta: '2026-11-30' },
]

/** La línea, con el importe prorrateado a los días del rango que toca (como GET_TOTAL_INV_GENERIC_DATE_RAGE). */
function genericLine(f: SrsKpiFilter) {
  const days = ['2026-11-15', '2026-11-16'].filter((d) => d >= f.fechaDesde && d <= f.fechaHasta).length
  if (!days) return []
  return [
    {
      dealerId: DEALER,
      kind: 'genericFree' as const,
      nro: 'GEN100',
      dateFrom: '2026-11-15',
      dateTo: '2026-11-16',
      department: 'Generic',
      service: 'Window Tint - Full',
      qty: 2,
      amount: 50 * days,
    },
  ]
}

function build() {
  const none = async () => []
  const service = new MonthlyClosingService(
    { assertRolAccion: async () => undefined, isExternalSession: async () => false } as never,
    { incomeLinesForRange: async (f: SrsKpiFilter) => genericLine(f), removedDealersOfProvider: none } as never,
    {
      amountsByDealerPeriodType: none,
      amountsByDealerEmployeeForPeriods: none,
      periodCoverage: async () => new Map(),
      dealerNames: async (_p: number, ids: number[]) => new Map(ids.map((id) => [id, 'AutoNation Nissan Miami'])),
    } as never,
    {
      getProvider: async () => ({ idContratista: 79, paymentMethod: 2, firstDayWeek: 0, payrollTaxPct: 0 }),
      getPeriods: async (_p: unknown, desde: string, hasta: string) => PERIODS.filter((p) => p.hasta >= desde && p.desde <= hasta),
      nonTintPieceworkRows: none,
    } as never,
    {
      amountsByDealer: none,
      linesForRange: none,
      pieceworkServiceLines: none,
      pieceworkLinesByWorkDate: none,
      pieceworkInExpenses: none,
      payrollDeductionRows: none,
    } as never,
    { idsWithRoleNameLike: async () => [5439], employeeCardsByIds: none } as never,
    { assertCompanyModule: async () => undefined } as never,
    {} as never,
  )
  return service
}

describe('G1: la Qty de una línea libre de Generic cuenta una vez con varias quincenas', () => {
  const service = build()
  const ask = (q: { month?: string; payPeriods?: string }) =>
    service.getSummary(ctx, { ...q, idDealer: String(DEALER), scope: 'tint' })

  it.each([
    ['el mes', { month: '2026-11' }, 100],
    ['la primera quincena', { payPeriods: '2026-10-31' }, 50],
    ['la segunda quincena', { payPeriods: '2026-11-16' }, 50],
    ['las dos quincenas', { payPeriods: '2026-10-31,2026-11-16' }, 100],
  ])('%s: Vehicles 2', async (_n, q, income) => {
    const d = await ask(q)
    expect(d.rows[0]).toMatchObject({ dealerId: DEALER, vehicles: 2, income })
  })

  it('By service y el Excel (la misma agrupación) con las dos quincenas: 2 vehículos y $100', async () => {
    const prepare = (q: object) => (service as any).prepare(ctx, { ...q, idDealer: String(DEALER), scope: 'tint' }, String(DEALER))
    const lines = await service.incomeLines(await prepare({ payPeriods: '2026-10-31,2026-11-16' }))
    expect(lines.map((l) => l.qty)).toEqual([2, 0])
    expect(groupClosingByService(lines, 'tint')).toMatchObject([{ vehicles: 2, cents: 10000 }])
  })

  it('genericQtyOnceAcrossRanges: dos líneas iguales de la misma invoice cuentan cada una una vez; las WO no se tocan', () => {
    const l = { kind: 'genericFree' as const, dealerId: 1, nro: 'G', dateFrom: 'a', dateTo: 'b', service: 's', qty: 3 }
    const wo = { ...l, kind: 'wo' as const, nro: 'W', qty: 1 }
    const out = genericQtyOnceAcrossRanges([
      [l, l, wo],
      [l, l, wo],
    ])
    expect(out.map((x) => x.qty)).toEqual([3, 3, 1, 0, 0, 1])
    expect(genericQtyOnceAcrossRanges([[l, l]]).map((x) => x.qty)).toEqual([3, 3])
  })
})
