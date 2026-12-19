/**
 * «WO Not Invoiced» de punta a punta contra la copia local del 04/12/2026 (plans/plan-wo-not-invoiced-y-bug-buscador-recurring,
 * T7). Solo lectura. Se salta solo, con aviso, si la base no es esa copia (la tarea se cierra con 0 salteados).
 *
 * 1. Las filas del modal + las importadas = la tarjeta (`getBillingKpis.unbilledValue`), al centavo (± 1 con cantidades
 *    con decimales); y el pie del modal (`total`) = la tarjeta.
 * 2. Los datos del clic de la tarjeta (D3) = las filas del modal: cuántos dealers y el único.
 * 3. Por dealer, el pase: las WO de la fila = las WO de la lista de WO to be Billed con el dealer, el rango, el Status y el
 *    Include Zero Value del pase, por id; y la plata de la fila = `summary.pending`. `pending` de cada WO de la lista = la
 *    suma de sus líneas pendientes.
 * 4. La tarjeta e Income by Dealer dan lo mismo que antes de A.1 (foto de T5, `wo-not-invoiced-foto-antes-a1.json`).
 */
import 'dotenv/config'
import { readFileSync } from 'fs'
import { join } from 'path'
import { DataSource } from 'typeorm'

import { srsDataSourceOptions } from 'src/srs/srs.datasource'
import { BillingKpiRepository } from './repository/billing-kpi.repository'
import { WoToBeBilledRepository } from './repository/wo-to-be-billed.repository'
import type { WoToBeBilledFilter } from './wo-to-be-billed-sql'
import type { SrsKpiFilter } from '../shared/kpi/srs-kpi-filter'
import { woNotInvoicedCountedLineSql, woNotInvoicedFromWhereSql } from '../shared/kpi/srs-kpi-wo-not-invoiced'

const LOCAL_COPY = 'srssui5_srs_20261204'
const ready = process.env.DB_DATABASE === LOCAL_COPY && process.env.DB_PORT === '3307'
if (!ready) console.warn(`SKIPPED wo-not-invoiced-integration.spec.ts: the database is not the local copy ${LOCAL_COPY} on 127.0.0.1:3307`)
const describeIf = ready ? describe : describe.skip

/** La foto de T5 (copia del 04/12, antes de A.1), al lado de este spec. */
const FOTO = join(__dirname, 'wo-not-invoiced-foto-antes-a1.json')
const WO_STATUS_COMPLETED = 7

/** Auto Wax y Alliance Dealer Solutions (con importadas: junio de 2026 es el caso mixto de G3). */
const COMPANIES = [79, 232] as const
const RANGES = [
  ['2026-11-01', '2026-11-30'],
  ['2026-06-01', '2026-06-30'],
] as const
const SWITCHES = [
  { filterDateDone: false, includeZero: false },
  { filterDateDone: true, includeZero: false },
  { filterDateDone: false, includeZero: true },
] as const

const cents = (n: unknown) => Math.round(Number(n) * 100)

describeIf('WO Not Invoiced — the card, the modal and WO to be Billed (local copy, read only)', () => {
  let srs: DataSource
  let kpi: BillingKpiRepository
  let wtb: WoToBeBilledRepository
  const dealersOf = new Map<number, number[]>()

  beforeAll(async () => {
    srs = new DataSource({ ...srsDataSourceOptions, name: 'wo-not-invoiced-it', logging: false } as never)
    await srs.initialize()
    kpi = new BillingKpiRepository(srs)
    wtb = new WoToBeBilledRepository(srs)
    for (const prov of [79, 232]) {
      const ids: { id: unknown }[] = await srs.query(
        'SELECT dr.id_dealer_customer AS id FROM DEALER_REL dr WHERE dr.id_dealer_provider = ? AND dr.estado = 1 AND dr.fecha_end IS NULL',
        [prov],
      )
      dealersOf.set(prov, ids.map((r) => Number(r.id)))
    }
  }, 60_000)

  afterAll(async () => {
    await srs?.destroy()
  })

  const kpiFilter = (prov: number, desde: string, hasta: string, sw: (typeof SWITCHES)[number]): SrsKpiFilter =>
    ({
      idDealerProvider: prov,
      idUsuario: 0,
      dealerIds: dealersOf.get(prov) as number[],
      fechaDesde: desde,
      fechaHasta: hasta,
      skipDealerRestriction: true,
      includeRemovedDealers: false,
      ...sw,
    }) as SrsKpiFilter

  const passFilter = (prov: number, dealer: number, desde: string, hasta: string, sw: (typeof SWITCHES)[number]): WoToBeBilledFilter => ({
    idDealerProvider: prov,
    idDealer: dealer,
    dateFrom: desde,
    dateTo: hasta,
    status: sw.filterDateDone ? [WO_STATUS_COMPLETED] : [],
    departments: [],
    services: [],
    invoiceType: null,
    includeZero: sw.includeZero,
    approved: '',
    wo: null,
    stock: null,
    price: null,
    ro: null,
    po: null,
    woIds: [],
  })

  for (const prov of COMPANIES) {
    for (const [desde, hasta] of RANGES) {
      for (const sw of SWITCHES) {
        it(
          `${prov} ${desde}..${hasta} done=${sw.filterDateDone} zero=${sw.includeZero}: card = modal; click data = rows; each row = WO to be Billed`,
          async () => {
            const f = kpiFilter(prov, desde, hasta, sw)
            const card = await kpi.getBillingKpis(f)
            const modal = await kpi.getWoNotInvoicedByDealer(f)

            // 1. filas + importadas = tarjeta; pie = tarjeta.
            const sum = modal.rows.reduce((s, r) => s + cents(r.value), 0) + cents(modal.imported.value)
            expect(Math.abs(sum - cents(card.unbilledValue))).toBeLessThanOrEqual(1)
            expect(cents(modal.total.value)).toBe(cents(card.unbilledValue))

            // 2. los datos del clic.
            expect(card.unbilledDealers).toBe(modal.rows.length)
            expect(card.unbilledOnlyDealerId).toBe(modal.rows.length === 1 ? modal.rows[0].dealerId : null)
            expect(card.unbilledImportedWos).toBe(modal.imported.wos)

            // 3. por dealer, el pase a WO to be Billed.
            for (const row of modal.rows) {
              const pf = passFilter(prov, row.dealerId, desde, hasta, sw)
              const list = await wtb.list(pf, 1, 100_000)
              const summary = await wtb.summary(pf)
              expect({ dealer: row.dealer, wos: list.rows.length }).toEqual({ dealer: row.dealer, wos: row.wos })
              // Las mismas WO, una por una (por id): las que cuenta la fila del modal y las que lista WO to be Billed.
              const nw = woNotInvoicedFromWhereSql(f)
              const ids: { id: unknown }[] = await srs.query(
                `SELECT DISTINCT i.id ${nw.sql} AND c.id = ? AND IFNULL(i.wo_imported, 0) = 0 AND ${woNotInvoicedCountedLineSql(sw.includeZero)}`,
                [...nw.params, row.dealerId],
              )
              expect({ dealer: row.dealer, ids: ids.map((r) => Number(r.id)).sort((a, b) => a - b) }).toEqual({
                dealer: row.dealer,
                ids: list.rows.map((r) => r.id).sort((a, b) => a - b),
              })
              expect({ dealer: row.dealer, value: cents(summary.pending) }).toEqual({ dealer: row.dealer, value: cents(row.value) })
              expect(cents(list.rows.reduce((s, r) => s + r.pending, 0))).toBe(cents(summary.pending))
            }
          },
          600_000,
        )
      }
    }
  }

  it('pending of a WO = the sum of its pending lines (pendingLines), with and without a Services filter', async () => {
    // JLR-18160 (Space Coast Melbourne, 04/05/2025): WO Total $149.00, WO Not Invoiced $50.00.
    const wo: { id: unknown; dealer: unknown; day: unknown }[] = await srs.query(
      `SELECT i.id, dpto.id_dealer AS dealer, DATE_FORMAT(i.fecha_alta, '%Y-%m-%d') AS day FROM INVOICE i
         JOIN DEPARTMENT dpto ON dpto.id = i.id_department WHERE i.full_nro = 'JLR-18160' AND i.id_dealer_provider = 79`,
    )
    expect(wo).toHaveLength(1)
    const day = String(wo[0].day)
    const pf = passFilter(79, Number(wo[0].dealer), day, day, { filterDateDone: false, includeZero: false })
    pf.woIds = [Number(wo[0].id)]
    const list = await wtb.list(pf, 1, 25)
    expect(list.rows).toHaveLength(1)
    expect(cents(list.rows[0].total)).toBe(14900)
    expect(cents(list.rows[0].pending)).toBe(5000)
    const lines = await wtb.pendingLines(pf)
    expect(cents(lines.reduce((s, l) => s + l.price, 0))).toBe(5000)
    // Con un filtro Services del servicio pendiente: total y pendiente de ese servicio (parámetros en su lugar, M3).
    const withService = { ...pf, services: [lines[0].idServiceInvoice] }
    const one = await wtb.list(withService, 1, 25)
    const sum = await wtb.summary(withService)
    expect(cents(one.rows[0].pending)).toBe(cents(lines[0].price))
    expect(cents(sum.pending)).toBe(cents(lines[0].price))
  }, 120_000)

  // Un caso por test: si la base local se traba en uno (la máquina de Docker es compartida), los demás informan igual.
  const FOTO_CASES = Object.entries(
    JSON.parse(readFileSync(FOTO, 'utf8')) as Record<
      string,
      { card: Record<string, number>; incomeByDealer: Record<string, number> }
    >,
  )
  it.each(FOTO_CASES)('4. %s: the card and Income by Dealer give the same as before A.1 (T5 snapshot), to the cent', async (name, before) => {
    const [provS, range, doneS, zeroS] = name.split(' ')
    const [desde, hasta] = range.split('..')
    const f = kpiFilter(Number(provS), desde, hasta, {
      filterDateDone: doneS === 'done=true',
      includeZero: zeroS === 'zero=true',
    } as (typeof SWITCHES)[number])
    const card = await kpi.getBillingKpis(f)
    expect({ name, ...before.card }).toEqual({
      name,
      unbilledWos: card.unbilledWos,
      unbilledValue: card.unbilledValue,
      unbilledServices: card.unbilledServices,
      unbilledWoTotalValue: card.unbilledWoTotalValue,
    })
    const byDealer = await kpi.incomeByDealerForRange(f)
    expect({ name, ...before.incomeByDealer }).toEqual({
      name,
      ...Object.fromEntries([...byDealer.entries()].map(([id, r]) => [String(id), r.notInvoiced])),
    })
  }, 180_000)
})
