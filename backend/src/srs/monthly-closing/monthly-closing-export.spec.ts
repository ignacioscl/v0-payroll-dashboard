import type { ClosingRowDto } from './dto/monthly-closing.dto'
import { type ClosingWorkbookInput, buildClosingWorkbook, closingSummaryColumns } from './monthly-closing-export'

/**
 * Hoja «By service» con dos dealers del mismo nombre (review de código de plans/plan-wtc-by-service-tinteros, MEDIO 4):
 * el tint conserva el desempate de antes (Department y Service); Monthly Closing deja juntas las filas de cada dealer.
 */
describe('By service del Excel con dos dealers del mismo nombre', () => {
  const line = (dealerId: number, department: string, service: string) => ({
    dealerId,
    kind: 'wo' as const,
    nro: 'W1',
    dateFrom: '2026-11-02',
    dateTo: '2026-11-02',
    department,
    service,
    qty: 1,
    cents: 100,
    tint: true,
  })
  const input = (scope: 'all' | 'tint'): ClosingWorkbookInput => ({
    scope,
    month: '2026-11',
    generatedAt: new Date('2026-12-10T12:00:00Z'),
    generatedBy: 'Test',
    dealersLabel: 'All',
    includeRemovedDealers: false,
    removedWithRows: [],
    periods: [],
    summary: { rows: [], total: { dealerId: -1, dealer: 'Total' } as ClosingRowDto, withoutDealer: null, periods: [] },
    income: [line(1, 'Sales', 'Tint A'), line(1, 'Service', 'Tint C'), line(2, 'Sales', 'Tint B')],
    payroll: [],
    expenses: [],
    dealerName: () => 'Same Name',
    isRemoved: () => false,
  })
  const sheetRows = (scope: 'all' | 'tint') => {
    const rows: string[] = []
    buildClosingWorkbook(input(scope))
      .getWorksheet('By service')!
      .eachRow((r, n) => {
        if (n >= 3) rows.push(`${r.getCell(2).value} / ${r.getCell(3).value}`)
      })
    return rows
  }

  it('tint: el orden de antes', () => {
    expect(sheetRows('tint')).toEqual(['Sales / Tint A', 'Sales / Tint B', 'Service / Tint C'])
  })

  it('Monthly Closing: las filas de cada dealer juntas, en el orden de su solapa', () => {
    expect(sheetRows('all')).toEqual(['Sales / Tint A', 'Service / Tint C', 'Sales / Tint B'])
  })
})

// «Without dealer» en el Summary del Excel: solo Payroll (plan-reunion-juan-18-11, 19/11). Igual que la pantalla.
const row = (dealerId: number, dealer: string): ClosingRowDto =>
  ({
    dealerId,
    dealer,
    income: 1000,
    payroll: 400,
    expenses: 100,
    profit: 500,
    pct: 50,
    accident: 20,
    vehicles: 3,
  }) as unknown as ClosingRowDto

const values = (scope: 'all' | 'tint', r: ClosingRowDto) =>
  Object.fromEntries(closingSummaryColumns(scope, () => false).map((c) => [c.header, c.value(r)]))

describe('closingSummaryColumns', () => {
  it.each(['all', 'tint'] as const)('%s: Without dealer lleva solo Payroll; las demás celdas van vacías', (scope) => {
    const v = values(scope, row(0, 'Without dealer'))
    expect(v.Dealer).toBe('Without dealer')
    expect(v.Payroll).toBe(400)
    for (const [header, value] of Object.entries(v)) {
      if (header !== 'Dealer' && header !== 'Payroll') expect(value).toBeNull()
    }
  })

  it.each(['all', 'tint'] as const)('%s: un dealer y el Total siguen con todas sus columnas', (scope) => {
    for (const r of [row(7, 'Dealer'), row(-1, 'Total')]) {
      const v = values(scope, r)
      expect(v).toMatchObject({ Income: 1000, Payroll: 400, Expenses: 100, 'Profit/Loss': 500, '%': 50 })
      if (scope === 'tint') expect(v.Vehicles).toBe(3)
    }
  })
})
