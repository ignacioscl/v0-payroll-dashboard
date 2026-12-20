/**
 * Reports › Open Invoices with a weekday «As of» (plans/plan-wo-not-invoiced-y-bug-buscador-recurring, part D; Tammy,
 * Auto Wax, 12/18/2026: before, only Sundays). Against the local copy of PROD of 12/04/2026, read only. Skips itself,
 * with a warning, when the database is not that copy.
 *
 * The date only decides which invoices enter: WO created by that day; TTK and Generic with DATE TO by that day. The
 * money is checked to the cent against an independent control that does not use the engine (GET_STATEMENT_ROW_AMOUNTS
 * kind 1, as open-invoices-integration.spec.ts).
 */
import 'dotenv/config'
import { DataSource } from 'typeorm'

import { srsDataSourceOptions } from 'src/srs/srs.datasource'
import { OpenInvoicesRepository, type OpenInvoicesFilter } from './repository/open-invoices.repository'
import { isValidOpenInvoicesAsOf } from './dto/open-invoices.dto'
import { moneyToCents } from '../shared/kpi/srs-kpi-row-money'

const LOCAL_COPY = 'srssui5_srs_20261204'
const ready = process.env.DB_DATABASE === LOCAL_COPY && process.env.DB_PORT === '3307'
if (!ready) console.warn(`SKIPPED open-invoices-as-of-weekday-integration.spec.ts: the database is not the local copy ${LOCAL_COPY} on 127.0.0.1:3307`)
const describeIf = ready ? describe : describe.skip

const AUTO_WAX = 79
const AUTO_WAX_ADMIN = 76
/** The 15 AutoNation dealers of Tammy's sheet, and dealer 938 (a TTK of the week with DATE TO on Monday 11/30). */
const DEALERS = [903, 286, 344, 664, 353, 86, 627, 301, 85, 364, 628, 76, 744, 665, 78, 938]
const SUNDAY = '2026-11-29'
const WEDNESDAY = '2026-12-02'

function filter(asOf: string, dealerIds: number[]): OpenInvoicesFilter {
  return { idDealerProvider: AUTO_WAX, idUsuario: AUTO_WAX_ADMIN, dealerIds, skipDealerRestriction: true, includeRemovedDealers: false, asOf }
}

async function controlByDealer(srs: DataSource, asOf: string, dealerIds: number[]): Promise<Map<number, number>> {
  const rows: { dealer: unknown; total: unknown }[] = await srs.query(
    `SELECT s.id_dealer AS dealer,
            ROUND(SUM(JSON_VALUE(GET_STATEMENT_ROW_AMOUNTS(?, s.id, 1, NULL, NULL), '$.total')), 2) AS total
     FROM INVOICE_STATEMENT s
     WHERE s.id_dealer_provider = ? AND s.estado = 1
       AND (CASE WHEN s.statement_type IN (5,6) AND s.fecha_hasta IS NOT NULL THEN s.fecha_hasta <= ?
                 ELSE s.fecha_create < DATE_ADD(?, INTERVAL 1 DAY) END)
       AND s.id_dealer IN (${dealerIds.join(',')})
     GROUP BY s.id_dealer`,
    [AUTO_WAX, AUTO_WAX, asOf, asOf],
  )
  const out = new Map(rows.map((r) => [Number(r.dealer), moneyToCents(r.total)]))
  for (const [id, c] of out) if (c === 0) out.delete(id)
  return out
}

function centsByDealer(rows: { dealerId: number; amount: number }[]): Map<number, number> {
  const out = new Map<number, number>()
  for (const r of rows) out.set(r.dealerId, (out.get(r.dealerId) ?? 0) + moneyToCents(r.amount))
  return out
}

function diffs(a: Map<number, number>, b: Map<number, number>): string[] {
  const out: string[] = []
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    if ((a.get(id) ?? 0) !== (b.get(id) ?? 0)) out.push(`${id}: report ${(a.get(id) ?? 0) / 100} vs control ${(b.get(id) ?? 0) / 100}`)
  }
  return out
}

describeIf('Open Invoices — «As of» on a weekday (local copy, read only)', () => {
  let srs: DataSource
  let repo: OpenInvoicesRepository

  beforeAll(async () => {
    srs = new DataSource({ ...srsDataSourceOptions, name: 'open-invoices-weekday-it', logging: false } as never)
    await srs.initialize()
    repo = new OpenInvoicesRepository(srs)
  }, 60_000)

  afterAll(async () => {
    await srs?.destroy()
  })

  it('a Wednesday passes the validation of the endpoint', () => {
    expect(isValidOpenInvoicesAsOf(WEDNESDAY, new Date('2026-12-18T15:00:00Z'))).toBe(true)
  })

  it.each([SUNDAY, WEDNESDAY])('As of %s: each dealer to the cent against the independent control', async (asOf) => {
    const rows = await repo.openRows(filter(asOf, DEALERS))
    expect(diffs(centsByDealer(rows), await controlByDealer(srs, asOf, DEALERS))).toEqual([])
  }, 300_000)

  it('As of a Wednesday: WO created by that day; TTK and Generic with DATE TO by that day, none after', async () => {
    const rows = await repo.openRows(filter(WEDNESDAY, DEALERS))
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) {
      if ((r.statementType === 5 || r.statementType === 6) && r.dateToYmd != null) expect(r.dateToYmd <= WEDNESDAY).toBe(true)
      else expect(r.createdYmd <= WEDNESDAY).toBe(true)
    }
  }, 300_000)

  it('a TTK whose DATE TO is the Monday after the Sunday enters with the Wednesday and not with the Sunday', async () => {
    const sunday = await repo.openRows(filter(SUNDAY, [938]))
    const wednesday = await repo.openRows(filter(WEDNESDAY, [938]))
    const monday = (rows: typeof sunday) => rows.filter((r) => r.statementType === 5 && r.dateToYmd === '2026-11-30')
    expect(monday(sunday)).toHaveLength(0)
    expect(monday(wednesday).length).toBeGreaterThan(0)
  }, 300_000)
})
