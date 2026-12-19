import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

import { SRS_CONNECTION } from '../../srs.datasource'
import { WorkflowStatus } from '../../production/entity/workflow.srsentity'
import {
  BillingKpiDto,
  BillingPeriodCollectionKpiDto,
  BillingWeekRowDto,
  ClosingLineDto,
  IncomeByDealerRowDto,
  IncomeByDealerYearDto,
  IncomeServicesYearDto,
  IncomeServiceVehiclesDto,
  RemovedDealerDto,
  UnbilledAgingBucketDto,
  UnbilledDealerRowDto,
  WoNotInvoicedByDealerDto,
} from '../dto/billing-kpi.dto'
import { billableLines, groupIncomeServices, groupServiceVehicles, serviceName, type IncomeCar } from '../income-services-math'
import { SrsKpiFilter } from '../../shared/kpi/srs-kpi-filter'
import {
  buildDealerFilterSql,
  removedDealersOfProviderListSql,
  removedDealersWithMoneySql,
  removedDealersProvider,
  woPeriodColumn,
  woStatusFilterSql,
} from '../../shared/kpi/srs-kpi-dealer-filter'
import { enumerateWeekBuckets, fillWeeklyGaps, weekEndInclusive } from '../../shared/kpi/srs-kpi-week'
import { applyZeroFilter, woHasPositiveTotalSql } from '../../shared/kpi/srs-kpi-zero-filter'
import { centsToMoney, sumMoneyToCents } from '../../shared/kpi/srs-kpi-row-money'
import { woServiceNotInvoicedSql } from '../../shared/kpi/srs-kpi-generic'
import {
  woNotInvoicedCountedLineSql,
  woNotInvoicedFromWhereSql,
  woNotInvoicedLineSql,
} from '../../shared/kpi/srs-kpi-wo-not-invoiced'
import {
  billedBaseOpts,
  billedStatementCohortSql,
  billedOpenCountSql,
  collectionRatePct,
  type ClosingLineKind,
  genericBilledLinesSql,
  roundMoney,
  ttkBilledLinesSql,
  woAssignedToSql,
  woBilledLinesSql,
  woFirstAssigneeSql,
  woPartialOverlapCountSql,
} from '../../shared/kpi/srs-kpi-billed-lines'

/** Cars looked up per query in Income by Dealer by service. */
const CAR_BATCH = 5000

/** Ventana hacia atrás para WOs Done sin facturar (aging / por dealer). */
export const UNBILLED_LOOKBACK_MONTHS = 6

function money(v: unknown): number {
  return Number(v ?? 0)
}

/** DATE columns come back as Date or 'YYYY-MM-DD' depending on the driver settings. */
function ymd(v: unknown): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  return String(v ?? '').slice(0, 10)
}

function toClosingLine(r: Record<string, unknown>): ClosingLineDto {
  return {
    dealerId: Number(r.dealerId),
    kind: String(r.kind) as ClosingLineKind,
    nro: String(r.nro ?? ''),
    dateFrom: ymd(r.dateFrom),
    dateTo: ymd(r.dateTo),
    department: String(r.department ?? ''),
    service: String(r.service ?? ''),
    qty: Number(r.qty ?? 1),
    // Exact value: the caller rounds once per line for the screen and adds cents per dealer.
    amount: money(r.amount),
    ...(r.idCar != null ? { idCar: Number(r.idCar) } : {}),
    // Only with withTinter (the WO lines; a WO line always has one, because the same statement filters by it).
    ...(r.idTinter !== undefined ? { idTinter: r.idTinter == null ? null : Number(r.idTinter) } : {}),
  }
}

@Injectable()
export class BillingKpiRepository {
  constructor(@InjectDataSource(SRS_CONNECTION) private readonly srs: DataSource) {}

  /** «Include removed dealers» shows only when this is true (plan-totales-income-centavos §4.3). */
  async hasRemovedDealersWithMoney(
    idDealerProvider: number,
    range: { fechaDesde: string; fechaHasta: string } | null,
    filterDateDone: boolean,
  ): Promise<boolean> {
    const q = removedDealersWithMoneySql(idDealerProvider, range, filterDateDone, WorkflowStatus.DONE)
    const rows = await this.srs.query(q.sql, q.params)
    return rows.length > 0
  }

  /** Every removed dealer of the provider: the screens mark their rows as «Removed» (§5, M1). */
  async removedDealersOfProvider(idDealerProvider: number): Promise<RemovedDealerDto[]> {
    const q = removedDealersOfProviderListSql(idDealerProvider)
    const rows: { dealerId: unknown; dealer: unknown }[] = await this.srs.query(q.sql, q.params)
    return rows.map((r) => ({ dealerId: Number(r.dealerId), dealer: String(r.dealer ?? '') }))
  }

  async getBillingKpis(filter: SrsKpiFilter): Promise<BillingKpiDto> {
    const { idDealerProvider, fechaDesde, fechaHasta, includeZero } = filter
    // WO Not Invoiced follows the same "Filter Date Completed" switch as the cards and the
    // Closing Report, so the three still add up with the box ticked (Tarea 10). One shared rule (A.1).
    const notInvoiced = woNotInvoicedFromWhereSql(filter)
    const pendingLine = woNotInvoicedLineSql()
    // The click of the card (D3) comes in the same answer as the money: how many dealers the modal would list, its only
    // one, and how many imported WO count (those open the modal, D2/G3). Imported WO are never in WO to be Billed.
    const countedLine = woNotInvoicedCountedLineSql(includeZero)
    const billableDealer = `CASE WHEN ${countedLine} AND i.wo_imported = 0 THEN c.id END`
    const { wo, ttk, gen } = billedBaseOpts(filter)

    // Income cards value the work billed with the discount of its invoice (C1).
    const woMoney = woBilledLinesSql({
      ...wo,
      withPeriodSplit: true,
      withAvgDoneToInvoiced: true,
      productionValue: true,
    })
    const ttkMoney = ttkBilledLinesSql({ ...ttk, withPeriodSplit: true, productionValue: true })
    const genMoney = genericBilledLinesSql({ ...gen, withPeriodSplit: true, productionValue: true })
    const woIds = woBilledLinesSql({ ...wo, idsOnly: true })
    const ttkIds = ttkBilledLinesSql({ ...ttk, idsOnly: true })
    const genIds = genericBilledLinesSql({ ...gen, idsOnly: true })
    const cohort = billedStatementCohortSql(woIds, ttkIds, genIds, includeZero)
    const overlap = woPartialOverlapCountSql(woIds, includeZero, fechaDesde, fechaHasta)

    const [unbilled, woInvoiced, ttkInvoiced, genericInvoiced, issued, partialOverlap] = await Promise.all([
      this.srs.query(
      `SELECT COUNT(DISTINCT i.id) AS unbilledWos,
              ROUND(IFNULL(SUM(isr.price * IFNULL(isr.qty, 1)), 0), 2) AS unbilledWoTotalValue,
              IFNULL(SUM(CASE WHEN ${pendingLine} THEN 1 ELSE 0 END), 0) AS unbilledServices,
              ROUND(IFNULL(SUM(CASE WHEN ${pendingLine}
                THEN isr.price * IFNULL(isr.qty, 1) END), 0), 2) AS unbilledValue,
              COUNT(DISTINCT ${billableDealer}) AS unbilledDealers,
              CASE WHEN COUNT(DISTINCT ${billableDealer}) = 1 THEN MAX(${billableDealer}) END AS unbilledOnlyDealerId,
              COUNT(DISTINCT CASE WHEN ${countedLine} AND i.wo_imported = 1 THEN i.id END) AS unbilledImportedWos
       ${notInvoiced.sql}`,
        notInvoiced.params,
      ),
      this.srs.query(woMoney.sql, woMoney.params),
      this.srs.query(ttkMoney.sql, ttkMoney.params),
      this.srs.query(genMoney.sql, genMoney.params),
      this.srs.query(cohort.sql, cohort.params),
      this.srs.query(overlap.sql, overlap.params),
    ])

    const u = unbilled[0] ?? {}
    const woRow = woInvoiced[0] ?? {}
    const ttkRow = ttkInvoiced[0] ?? {}
    const genRow = genericInvoiced[0] ?? {}
    const i = issued[0] ?? {}
    const po = partialOverlap[0] ?? {}

    const woTotal = money(woRow.invoiced)
    const woInRange = money(woRow.invoicedInRange)
    const ttkTotal = money(ttkRow.invoiced)
    const ttkInRange = money(ttkRow.invoicedInRange)
    const genTotal = money(genRow.invoiced)
    const genInRange = money(genRow.invoicedInRange)
    const invoicedValue = roundMoney(woTotal + ttkTotal + genTotal)
    const statementsIssued = Number(i.statementsIssued ?? 0)
    const unbilledOnlyDealerId = u.unbilledOnlyDealerId == null ? null : Number(u.unbilledOnlyDealerId)
    // A removed dealer (only with «Include removed dealers») is not a link: WO to be Billed does not take it (403).
    const unbilledOnlyDealerRemoved =
      unbilledOnlyDealerId != null && filter.includeRemovedDealers
        ? (await this.removedDealersOfProvider(idDealerProvider)).some((d) => d.dealerId === unbilledOnlyDealerId)
        : false

    return {
      invoicedValue,
      statementsIssued,
      avgInvoiceValue: statementsIssued > 0 ? roundMoney(invoicedValue / statementsIssued) : 0,
      unbilledWos: Number(u.unbilledWos ?? 0),
      unbilledValue: money(u.unbilledValue),
      unbilledServices: Number(u.unbilledServices ?? 0),
      unbilledWoTotalValue: money(u.unbilledWoTotalValue),
      unbilledDealers: Number(u.unbilledDealers ?? 0),
      unbilledOnlyDealerId,
      unbilledOnlyDealerRemoved,
      unbilledImportedWos: Number(u.unbilledImportedWos ?? 0),
      avgDoneToInvoicedDays: money(woRow.avgDoneToInvoicedDays),
      sentPct: money(i.sentPct),
      unsentStatements: Number(i.unsentStatements ?? 0),
      partialOverlapWoStatements: Number(po.partialOverlapWoStatements ?? 0),
      woInvoicedValue: woTotal,
      woInvoicedInRangeValue: woInRange,
      woInvoicedOutsideRangeValue: this.splitOutside(woTotal, woInRange),
      ttkInvoicedValue: ttkTotal,
      ttkInvoicedInRangeValue: ttkInRange,
      ttkInvoicedOutsideRangeValue: this.splitOutside(ttkTotal, ttkInRange),
      genericInvoicedValue: genTotal,
      genericInvoicedInRangeValue: genInRange,
      genericInvoicedOutsideRangeValue: this.splitOutside(genTotal, genInRange),
    }
  }

  /**
   * The modal «WO Not Invoiced by dealer» (A.1): one query with the shared rule, grouped by the dealer of the WO department
   * and whether the WO is imported. The rows are the dealers WO to be Billed can show; the imported WO go apart (D2). The
   * money comes without rounding by group: each row is rounded, and the total once over the sum (the card's rounding).
   */
  async getWoNotInvoicedByDealer(filter: SrsKpiFilter): Promise<WoNotInvoicedByDealerDto> {
    const notInvoiced = woNotInvoicedFromWhereSql(filter)
    const counted = woNotInvoicedCountedLineSql(filter.includeZero)
    const rows: { dealerId: unknown; imported: unknown; wos: unknown; value: unknown }[] = await this.srs.query(
      `SELECT c.id AS dealerId, IFNULL(i.wo_imported, 0) AS imported,
              COUNT(DISTINCT CASE WHEN ${counted} THEN i.id END) AS wos,
              IFNULL(SUM(CASE WHEN ${woNotInvoicedLineSql()} THEN isr.price * IFNULL(isr.qty, 1) END), 0) AS value
       ${notInvoiced.sql}
       GROUP BY c.id, IFNULL(i.wo_imported, 0)`,
      notInvoiced.params,
    )
    // The money stays as the exact DECIMAL of the base: each row and the total are rounded once, like ROUND(SUM(…), 2)
    // of the card, so the footer gives the card's cent (code review M3).
    const billable = new Map<number, { wos: number; values: unknown[] }>()
    const imported: unknown[] = []
    const all: unknown[] = []
    let importedWos = 0
    let totalWos = 0
    for (const r of rows) {
      const wos = Number(r.wos ?? 0)
      totalWos += wos
      all.push(r.value)
      if (Number(r.imported) === 1) {
        importedWos += wos
        imported.push(r.value)
        continue
      }
      const id = Number(r.dealerId)
      const prev = billable.get(id) ?? { wos: 0, values: [] }
      billable.set(id, { wos: prev.wos + wos, values: [...prev.values, r.value] })
    }
    const cents = (values: unknown[]) => sumMoneyToCents(values)
    const ids = [...billable.entries()].filter(([, v]) => v.wos > 0 || cents(v.values) !== 0).map(([id]) => id)
    const names = await this.dealerNames(filter.idDealerProvider, ids)
    const out = ids
      .map((id) => {
        const v = billable.get(id) as { wos: number; values: unknown[] }
        return { dealerId: id, dealer: names.get(id) ?? String(id), wos: v.wos, value: centsToMoney(cents(v.values)) }
      })
      .sort((a, b) => b.value - a.value || a.dealer.localeCompare(b.dealer))
    return {
      rows: out,
      imported: { wos: importedWos, value: centsToMoney(cents(imported)) },
      total: { wos: totalWos, value: centsToMoney(cents(all)) },
    }
  }

  private splitOutside(total: number, inRange: number): number {
    return roundMoney(total - inRange)
  }

  async getUnbilledAging(filter: SrsKpiFilter): Promise<UnbilledAgingBucketDto[]> {
    const inv = buildDealerFilterSql(
      'invoice',
      filter.idUsuario,
      filter.dealerIds,
      filter.skipDealerRestriction,
      removedDealersProvider(filter),
    )
    const woZero = applyZeroFilter(filter.includeZero, woHasPositiveTotalSql('i'))
    const rows = await this.srs.query(
      `SELECT CASE WHEN DATEDIFF(NOW(), DATE(i.fecha_alta)) <= 7  THEN '0-7 days'
                   WHEN DATEDIFF(NOW(), DATE(i.fecha_alta)) <= 14 THEN '8-14 days'
                   WHEN DATEDIFF(NOW(), DATE(i.fecha_alta)) <= 30 THEN '15-30 days'
                   ELSE '31+ days' END                              AS bucket,
              COUNT(DISTINCT i.id)                                  AS wos,
              ROUND(IFNULL(SUM(CASE WHEN isr.id_invoice IS NOT NULL AND ${woServiceNotInvoicedSql()}
                THEN isr.price * IFNULL(isr.qty, 1) END), 0), 2) AS value
       FROM INVOICE i
       ${inv.join}
       LEFT JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id
       WHERE i.estado = 1 AND i.id_workflow = ${WorkflowStatus.DONE}
         AND i.id_dealer_provider = ?
         ${inv.and}
         AND i.fecha_alta >= DATE_SUB(CURDATE(), INTERVAL ${UNBILLED_LOOKBACK_MONTHS} MONTH)
         AND WO_IS_FULL_INVOICED(i.id) = 0${woZero}
       GROUP BY bucket`,
      [filter.idDealerProvider, ...inv.params],
    )
    return rows.map((r: any) => ({ bucket: r.bucket, wos: Number(r.wos), value: Number(r.value) }))
  }

  async getBillingByWeek(filter: SrsKpiFilter): Promise<BillingWeekRowDto[]> {
    const { fechaDesde, fechaHasta } = filter
    const { wo, ttk, gen } = billedBaseOpts(filter)
    const weekBuckets = enumerateWeekBuckets(fechaDesde, fechaHasta).map((start) => ({
      start,
      end: weekEndInclusive(start, fechaHasta),
    }))
    // Same valuation as the Income cards (C1: discount, no tax), so the bars add up to the cards.
    const woQ = woBilledLinesSql({ ...wo, groupBy: 'week', productionValue: true })
    const ttkQ = ttkBilledLinesSql({ ...ttk, groupBy: 'week', productionValue: true })
    const genQ = genericBilledLinesSql({ ...gen, groupBy: 'week', weekBuckets, productionValue: true })
    const [woRows, ttkRows, genRows] = await Promise.all([
      this.srs.query(woQ.sql, woQ.params),
      this.srs.query(ttkQ.sql, ttkQ.params),
      this.srs.query(genQ.sql, genQ.params),
    ])
    const byWeek = new Map<string, number>()
    const add = (rows: any[]) => {
      for (const r of rows) {
        const key = String(r.bucketStart).slice(0, 10)
        byWeek.set(key, roundMoney((byWeek.get(key) ?? 0) + money(r.invoiced)))
      }
    }
    add(woRows)
    add(ttkRows)
    add(genRows)
    const mapped: BillingWeekRowDto[] = [...byWeek.entries()].map(([weekStart, invoicedValue]) => ({
      weekStart,
      invoicedValue,
    }))
    return fillWeeklyGaps(mapped, fechaDesde, fechaHasta, (weekStart) => ({
      weekStart,
      invoicedValue: 0,
    }))
  }

  async getUnbilledByDealer(filter: SrsKpiFilter): Promise<UnbilledDealerRowDto[]> {
    const inv = buildDealerFilterSql(
      'invoice',
      filter.idUsuario,
      filter.dealerIds,
      filter.skipDealerRestriction,
      removedDealersProvider(filter),
    )
    const woZero = applyZeroFilter(filter.includeZero, woHasPositiveTotalSql('i'))
    const rows = await this.srs.query(
      `SELECT c.id                                                  AS dealerId,
              GET_DEALER_NAME_BY_PROVIDER(?, c.id)                  AS dealer,
              COUNT(DISTINCT i.id)                                  AS wos,
              IFNULL(SUM(CASE WHEN isr.id_invoice IS NOT NULL AND ${woServiceNotInvoicedSql()} THEN 1 ELSE 0 END), 0) AS services,
              ROUND(IFNULL(SUM(CASE WHEN isr.id_invoice IS NOT NULL AND ${woServiceNotInvoicedSql()}
                THEN isr.price * IFNULL(isr.qty, 1) END), 0), 2) AS value,
              MAX(DATEDIFF(NOW(), DATE(i.fecha_alta)))              AS oldestDays
       FROM INVOICE i
       ${inv.join}
       LEFT JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id
       WHERE i.estado = 1 AND i.id_workflow = ${WorkflowStatus.DONE}
         AND i.id_dealer_provider = ?
         ${inv.and}
         AND i.fecha_alta >= DATE_SUB(CURDATE(), INTERVAL ${UNBILLED_LOOKBACK_MONTHS} MONTH)
         AND WO_IS_FULL_INVOICED(i.id) = 0${woZero}
       GROUP BY c.id
       ORDER BY value DESC`,
      [filter.idDealerProvider, filter.idDealerProvider, ...inv.params],
    )
    return rows.map((r: any) => ({
      dealerId: Number(r.dealerId),
      dealer: r.dealer,
      wos: Number(r.wos),
      services: Number(r.services ?? 0),
      value: Number(r.value),
      oldestDays: Number(r.oldestDays ?? 0),
    }))
  }

  /**
   * Income by Dealer (T1 of plans/plan-totales-income-centavos/PLAN.md): the Income of the Billing
   * cards — WO + TTK + Generic Invoiced (discount, no tax) + WO Not Invoiced — split by dealer, one
   * run per year. Each run is exactly getBillingKpis with the header range set to that year, so
   * the Total of a year is the Income card of that year, to the cent. The years run one after the
   * other (the SRS pool has 5 connections).
   */
  async getIncomeByDealer(
    filter: SrsKpiFilter,
    years: { year: number; fechaDesde: string; fechaHasta: string; partial: boolean }[],
  ): Promise<IncomeByDealerYearDto[]> {
    const out: IncomeByDealerYearDto[] = []
    const dealerIdsSeen = new Set<number>()
    const perYear: { meta: (typeof years)[number]; rows: Map<number, Omit<IncomeByDealerRowDto, 'dealer'>> }[] = []

    for (const y of years) {
      const rows = await this.incomeByDealerForRange({ ...filter, fechaDesde: y.fechaDesde, fechaHasta: y.fechaHasta })
      for (const id of rows.keys()) dealerIdsSeen.add(id)
      perYear.push({ meta: y, rows })
    }

    const names = await this.dealerNames(filter.idDealerProvider, [...dealerIdsSeen])

    for (const { meta, rows } of perYear) {
      const dealers = [...rows.values()]
        .map((r) => ({ ...r, dealer: names.get(r.dealerId) ?? '' }))
        .sort((a, b) => b.income - a.income || a.dealer.localeCompare(b.dealer))
      const totalCents = dealers.reduce((acc, r) => acc + Math.round(r.income * 100), 0)
      out.push({
        year: meta.year,
        fechaDesde: meta.fechaDesde,
        fechaHasta: meta.fechaHasta,
        partial: meta.partial,
        total: totalCents / 100,
        dealers,
      })
    }
    return out
  }

  /**
   * The four Income parts of one range, by dealer (c.id of each builder, like the cards). Income by
   * Dealer and Monthly Closing both read it (T1 of plans/plan-monthly-closing/PLAN.md).
   */
  async incomeByDealerForRange(
    filter: SrsKpiFilter,
  ): Promise<Map<number, Omit<IncomeByDealerRowDto, 'dealer'>>> {
    const notInvoiced = woNotInvoicedFromWhereSql(filter)
    const { wo, ttk, gen } = billedBaseOpts(filter)
    const byDealer = { groupBy: 'dealer' as const, productionValue: true }
    const woQ = woBilledLinesSql({ ...wo, ...byDealer })
    const ttkQ = ttkBilledLinesSql({ ...ttk, ...byDealer })
    const genQ = genericBilledLinesSql({ ...gen, ...byDealer })

    // WO Not Invoiced: the query of getBillingKpis, grouped by the dealer of the WO department.
    const [unbilledRows, woRows, ttkRows, genRows] = await Promise.all([
      this.srs.query(
        `SELECT c.id AS dealerId,
                ROUND(IFNULL(SUM(CASE WHEN ${woNotInvoicedLineSql()}
                  THEN isr.price * IFNULL(isr.qty, 1) END), 0), 2) AS unbilledValue
         ${notInvoiced.sql}
         GROUP BY c.id`,
        notInvoiced.params,
      ),
      this.srs.query(woQ.sql, woQ.params),
      this.srs.query(ttkQ.sql, ttkQ.params),
      this.srs.query(genQ.sql, genQ.params),
    ])

    const rows = new Map<number, Omit<IncomeByDealerRowDto, 'dealer'>>()
    const ensure = (dealerId: number) => {
      let r = rows.get(dealerId)
      if (!r) {
        r = { dealerId, wo: 0, ttk: 0, generic: 0, notInvoiced: 0, income: 0 }
        rows.set(dealerId, r)
      }
      return r
    }
    for (const r of woRows) ensure(Number(r.dealerId)).wo = money(r.invoiced)
    for (const r of ttkRows) ensure(Number(r.dealerId)).ttk = money(r.invoiced)
    for (const r of genRows) ensure(Number(r.dealerId)).generic = money(r.invoiced)
    for (const r of unbilledRows) ensure(Number(r.dealerId)).notInvoiced = money(r.unbilledValue)
    for (const [id, r] of rows) {
      r.income = roundMoney(r.wo + r.ttk + r.generic + r.notInvoiced)
      // A dealer with every part at $0 (e.g. only zero-value lines) is not a row.
      if (r.income === 0 && r.wo === 0 && r.ttk === 0 && r.generic === 0 && r.notInvoiced === 0) rows.delete(id)
    }
    return rows
  }

  /**
   * Every line of the Closing in the range (T1 of plans/plan-monthly-closing/PLAN.md): the same
   * four parts and WHERE as incomeByDealerForRange, one row per line, so the lines of a dealer add
   * up to its Income. WO not invoiced is one row per WO service that is on no active invoice.
   * With withCar the two WO parts also bring the car of the WO (idCar), for Income by Dealer by
   * service (plans/plan-income-by-dealer-por-servicio T1); without it the SQL is unchanged.
   * With assignedTo the two WO parts keep only the WO assigned to one of those employees (Window Tint
   * Closing, plans/plan-window-tint-closing-tint-y-servicios T2); an empty list brings no WO line. TTK and
   * Generic lines are not touched by it.
   * With withTinter (needs assignedTo) the two WO parts also bring the first of those employees on the WO's
   * list (idTinter, woFirstAssigneeSql), in the same statement as the line (plans/plan-wtc-by-service-tinteros T2).
   */
  async incomeLinesForRange(
    filter: SrsKpiFilter,
    opts: { withCar?: boolean; assignedTo?: readonly number[]; withTinter?: boolean } = {},
  ): Promise<ClosingLineDto[]> {
    const { idDealerProvider, idUsuario, dealerIds, fechaDesde, fechaHasta, includeZero, filterDateDone, skipDealerRestriction } =
      filter
    const withCar = opts.withCar === true
    const skipWo = opts.assignedTo !== undefined && opts.assignedTo.length === 0
    if (opts.withTinter && opts.assignedTo === undefined) throw new Error('withTinter needs assignedTo')
    const tinterIds = opts.withTinter && !skipWo ? opts.assignedTo : undefined
    const assigned = woAssignedToSql('i', opts.assignedTo)
    const tinter = woFirstAssigneeSql('i', tinterIds)
    const woZero = applyZeroFilter(includeZero, woHasPositiveTotalSql('i'))
    const inv = buildDealerFilterSql('invoice', idUsuario, dealerIds, skipDealerRestriction, removedDealersProvider(filter))
    const periodCol = woPeriodColumn(filterDateDone)
    const { wo, ttk, gen } = billedBaseOpts(filter)
    const byLine = { groupBy: 'closingLine' as const, productionValue: true }
    const woQ = woBilledLinesSql({
      ...wo,
      ...byLine,
      ...(withCar ? { withCar: true } : {}),
      ...(opts.assignedTo && !skipWo ? { assignedTo: opts.assignedTo } : {}),
      ...(tinterIds ? { withTinter: tinterIds } : {}),
    })
    const ttkQ = ttkBilledLinesSql({ ...ttk, ...byLine })
    const genQ = genericBilledLinesSql({ ...gen, ...byLine })

    const [unbilledRows, woRows, ttkRows, genRows] = await Promise.all([
      skipWo
        ? Promise.resolve([])
        : this.srs.query(
        `SELECT c.id AS dealerId, 'woUnbilled' AS kind, i.full_nro AS nro,
                ${periodCol} AS dateFrom, ${periodCol} AS dateTo, d.nombre AS department,
                isv.nombre AS service, IFNULL(isr.qty, 1) AS qty,
                isr.price * IFNULL(isr.qty, 1) AS amount${withCar ? ', i.id_car AS idCar' : ''}${tinter.sql}
         FROM INVOICE i
         ${inv.join}
         JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id
         LEFT JOIN INVOICE_SERVICE isv ON isv.id = isr.id_service_invoice
         WHERE i.estado = 1
           AND i.id_dealer_provider = ?
           ${inv.and}
           ${woStatusFilterSql(filterDateDone, WorkflowStatus.DONE)}
           AND ${periodCol} >= ? AND ${periodCol} < DATE_ADD(?, INTERVAL 1 DAY)
           AND WO_IS_FULL_INVOICED(i.id) = 0${woZero}
           AND ${woServiceNotInvoicedSql()}${assigned.sql}`,
        [...tinter.params, idDealerProvider, ...inv.params, fechaDesde, fechaHasta, ...assigned.params],
      ),
      skipWo ? Promise.resolve([]) : this.srs.query(woQ.sql, woQ.params),
      this.srs.query(ttkQ.sql, ttkQ.params),
      this.srs.query(genQ.sql, genQ.params),
    ])

    return [...woRows, ...unbilledRows, ...ttkRows, ...genRows].map(toClosingLine)
  }

  /**
   * Income by Dealer by service (T2 of plans/plan-income-by-dealer-por-servicio/PLAN.md): the lines of
   * incomeLinesForRange with the car of each WO, grouped by dealer → service, with Qty and different VINs.
   * The lines of a dealer add up to its Income by Dealer row, to the cent. The years run one after the
   * other, like getIncomeByDealer (the SRS pool is small).
   */
  async getIncomeServicesByDealer(
    filter: SrsKpiFilter,
    years: { year: number; fechaDesde: string; fechaHasta: string; partial: boolean }[],
    withVehicles: boolean,
  ): Promise<IncomeServicesYearDto[]> {
    const perYear: { meta: (typeof years)[number]; lines: ClosingLineDto[] }[] = []
    for (const y of years) {
      const lines = await this.incomeLinesForRange({ ...filter, fechaDesde: y.fechaDesde, fechaHasta: y.fechaHasta }, { withCar: true })
      perYear.push({ meta: y, lines: billableLines(lines) })
    }
    const all = perYear.flatMap((p) => p.lines)
    const carIds = [...new Set(all.map((l) => l.idCar).filter((id): id is number => id != null))]
    const cars = await this.carsByIds(carIds, withVehicles)
    const names = await this.dealerNames(filter.idDealerProvider, [...new Set(all.map((l) => l.dealerId))])
    return perYear.map(({ meta, lines }) => ({
      year: meta.year,
      fechaDesde: meta.fechaDesde,
      fechaHasta: meta.fechaHasta,
      partial: meta.partial,
      ...groupIncomeServices(lines, cars, names, withVehicles),
    }))
  }

  /**
   * The vehicles of one service of one dealer in one year (plans/plan-income-by-dealer-ttk-y-autos T3): the same lines as
   * the open row (incomeLinesForRange with withCar, billableLines), only the WO lines of that service, grouped by VIN.
   * The cars come only from ids of those provider-scoped lines.
   */
  async getIncomeServiceVehicles(
    filter: SrsKpiFilter,
    year: { year: number; fechaDesde: string; fechaHasta: string },
    service: string,
  ): Promise<IncomeServiceVehiclesDto> {
    const lines = billableLines(
      await this.incomeLinesForRange({ ...filter, fechaDesde: year.fechaDesde, fechaHasta: year.fechaHasta }, { withCar: true }),
    ).filter((l) => (l.kind === 'wo' || l.kind === 'woUnbilled') && serviceName(l.service) === serviceName(service))
    const carIds = [...new Set(lines.map((l) => l.idCar).filter((id): id is number => id != null))]
    const cars = await this.carsByIds(carIds, true)
    return {
      year: year.year,
      fechaDesde: year.fechaDesde,
      fechaHasta: year.fechaHasta,
      ...groupServiceVehicles(lines, cars, service),
    }
  }

  /**
   * The cars of the WO lines (ids that came out of the provider-scoped lines): VIN as UPPER(TRIM()), and make,
   * model and year only for the list of vehicles. In batches of 5,000 ids.
   */
  private async carsByIds(ids: number[], withDetail: boolean): Promise<Map<number, IncomeCar>> {
    const cars = new Map<number, IncomeCar>()
    const detailCols = withDetail ? ', mk.nombre AS make, md.nombre AS model, car.year AS carYear' : ''
    const detailJoins = withDetail
      ? `LEFT JOIN datos_parametricos mk ON mk.id_dato_parametrico = car.id_make
         LEFT JOIN datos_parametricos md ON md.id_dato_parametrico = car.id_model`
      : ''
    for (let i = 0; i < ids.length; i += CAR_BATCH) {
      const batch = ids.slice(i, i + CAR_BATCH)
      const rows = await this.srs.query(
        `SELECT car.id AS idCar, UPPER(TRIM(car.vin)) AS vin${detailCols}
         FROM CAR car
         ${detailJoins}
         WHERE car.id IN (${batch.map(() => '?').join(',')})`,
        batch,
      )
      for (const r of rows) {
        cars.set(Number(r.idCar), {
          vin: String(r.vin ?? ''),
          make: String(r.make ?? ''),
          model: String(r.model ?? ''),
          year: r.carYear != null && r.carYear !== '' ? Number(r.carYear) : null,
        })
      }
    }
    return cars
  }

  /**
   * Dealer names as the company calls them (rule dealer-display-name-by-provider). Only ids that
   * came out of the provider-scoped queries above get here.
   */
  private async dealerNames(idDealerProvider: number, ids: number[]): Promise<Map<number, string>> {
    const names = new Map<number, string>()
    if (ids.length === 0) return names
    const rows = await this.srs.query(
      `SELECT c.id AS dealerId, GET_DEALER_NAME_BY_PROVIDER(?, c.id) AS dealer
       FROM CONTRATISTA c
       WHERE c.id IN (${ids.map(() => '?').join(',')})`,
      [idDealerProvider, ...ids],
    )
    for (const r of rows) names.set(Number(r.dealerId), String(r.dealer ?? ''))
    return names
  }

  async getPeriodCollectionKpis(filter: SrsKpiFilter): Promise<BillingPeriodCollectionKpiDto> {
    const { includeZero } = filter
    const { wo, ttk, gen } = billedBaseOpts(filter)
    // Billed valuation (real money) plus the Income valuation in the same pass (V21).
    const woMoney = woBilledLinesSql({ ...wo, withPeriodSplit: true, withProductionSplit: true })
    const ttkMoney = ttkBilledLinesSql({ ...ttk, withPeriodSplit: true, withProductionSplit: true })
    const genMoney = genericBilledLinesSql({ ...gen, withPeriodSplit: true, withProductionSplit: true })
    const woIds = woBilledLinesSql({ ...wo, idsOnly: true })
    const ttkIds = ttkBilledLinesSql({ ...ttk, idsOnly: true })
    const genIds = genericBilledLinesSql({ ...gen, idsOnly: true })
    const woOwing = woBilledLinesSql({ ...wo, debtOnly: true, groupBy: 'statement' })
    const ttkOwing = ttkBilledLinesSql({ ...ttk, debtOnly: true, groupBy: 'statement' })
    const genOwing = genericBilledLinesSql({ ...gen, debtOnly: true, groupBy: 'statement' })
    const cohort = billedStatementCohortSql(woIds, ttkIds, genIds, includeZero)
    const unpaidQ = billedOpenCountSql(woOwing, ttkOwing, genOwing)

    const [woRows, ttkRows, genRows, issued, unpaid] = await Promise.all([
      this.srs.query(woMoney.sql, woMoney.params),
      this.srs.query(ttkMoney.sql, ttkMoney.params),
      this.srs.query(genMoney.sql, genMoney.params),
      this.srs.query(cohort.sql, cohort.params),
      this.srs.query(unpaidQ.sql, unpaidQ.params),
    ])

    const invoicedValue = roundMoney(
      money(woRows[0]?.invoiced) + money(ttkRows[0]?.invoiced) + money(genRows[0]?.invoiced),
    )
    const collectedValue = roundMoney(
      money(woRows[0]?.collected) + money(ttkRows[0]?.collected) + money(genRows[0]?.collected),
    )
    const unpaidInPeriodValue = roundMoney(invoicedValue - collectedValue)
    const statementsIssued = Number(issued[0]?.statementsIssued ?? 0)
    // Same lines as the three Income invoiced cards, so Unpaid = WO + TTK + Generic Invoiced −
    // Collected closes with the numbers on screen. The three cards now count every line of the
    // range — WO by its date, punches by their punch date and the free lines of a generic
    // prorated over the days that fall inside — so Collected and Unpaid follow those same lines
    // (D2/D3), not only the invoices whose period is wholly inside the range.
    // Production valuation (work × the discount of its invoice, no tax): the big Collected
    // number and the collection rate.
    const w = woRows[0] ?? {}
    const tk = ttkRows[0] ?? {}
    const g = genRows[0] ?? {}
    const incomeInvoicedValue = roundMoney(
      money(w.invoicedProduction) + money(tk.invoicedProduction) + money(g.invoicedProduction),
    )
    // Collected by type: the screen rounds each invoiced card on its own, so it has to round the
    // collected money the same way or Unpaid shows −$1 with everything collected.
    const incomeCollectedWoValue = roundMoney(money(w.collectedProduction))
    const incomeCollectedTtkValue = roundMoney(money(tk.collectedProduction))
    const incomeCollectedGenericValue = roundMoney(money(g.collectedProduction))
    const incomeCollectedValue = roundMoney(
      money(w.collectedProduction) + money(tk.collectedProduction) + money(g.collectedProduction),
    )
    // Same lines, actual money (with tax and discount): the subtitles.
    const incomeInvoicedRealValue = roundMoney(
      money(w.invoiced) + money(tk.invoiced) + money(g.invoiced),
    )
    const incomeCollectedRealValue = roundMoney(
      money(w.collected) + money(tk.collected) + money(g.collected),
    )

    return {
      incomeInvoicedValue,
      incomeCollectedValue,
      incomeCollectedWoValue,
      incomeCollectedTtkValue,
      incomeCollectedGenericValue,
      incomeInvoicedRealValue,
      incomeCollectedRealValue,
      incomeCollectionRatePct: collectionRatePct(incomeCollectedValue, incomeInvoicedValue),
      invoicedValue,
      statementsIssued,
      avgInvoiceValue: statementsIssued > 0 ? roundMoney(invoicedValue / statementsIssued) : 0,
      collectedValue,
      collectionRatePct: collectionRatePct(collectedValue, invoicedValue),
      unpaidInPeriodValue,
      unpaidInPeriodStatements: Number(unpaid[0]?.unpaidStatements ?? 0),
    }
  }
}
