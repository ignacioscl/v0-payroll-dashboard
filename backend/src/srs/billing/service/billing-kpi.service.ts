import { BadRequestException, Inject, Injectable } from '@nestjs/common'

import { BillingKpiRepository } from '../repository/billing-kpi.repository'
import {
  BillingKpiDto,
  IncomeByDealerDto,
  IncomeByDealerServicesQueryDto,
  IncomeServicesByDealerDto,
  IncomeServiceVehiclesDto,
  IncomeServiceVehiclesQueryDto,
  RemovedDealersAvailableDto,
  RemovedDealersAvailableQueryDto,
} from '../dto/billing-kpi.dto'
import { SrsContext } from '../../auth/srs-auth-context.service'
import {
  ROL_ACCION_REPORT_BUSINESS_KPIS,
  ROL_ACCION_REPORT_INCOME_BY_DEALER,
  SrsPermissionRepository,
} from '../../auth/srs-permission.repository'
import { SrsKpiQueryDto } from '../../shared/kpi/srs-kpi-query.dto'
import { buildSrsKpiFilter } from '../../shared/kpi/srs-kpi-filter'
import { parseFilterDateDone, skipDealerRestrictionForRol } from '../../shared/kpi/srs-kpi-dealer-filter'

/** Header range split by calendar year, each year cropped to the range (D1). */
export function splitRangeByYear(
  fechaDesde: string,
  fechaHasta: string,
): { year: number; fechaDesde: string; fechaHasta: string; partial: boolean }[] {
  const from = String(fechaDesde).slice(0, 10)
  const to = String(fechaHasta).slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    throw new BadRequestException('fechaDesde must be on or before fechaHasta')
  }
  const out: { year: number; fechaDesde: string; fechaHasta: string; partial: boolean }[] = []
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
    const yearStart = `${year}-01-01`
    const yearEnd = `${year}-12-31`
    const start = from > yearStart ? from : yearStart
    const end = to < yearEnd ? to : yearEnd
    out.push({ year, fechaDesde: start, fechaHasta: end, partial: start !== yearStart || end !== yearEnd })
  }
  return out
}

@Injectable()
export class BillingKpiService {
  constructor(
    @Inject(BillingKpiRepository) private readonly repository: BillingKpiRepository,
    @Inject(SrsPermissionRepository) private readonly permissions: SrsPermissionRepository,
  ) {}

  /**
   * The Billing tab of Business KPIs (and the cards the Payroll Spend tab borrows): «Report Pro > Business KPIs» (148,
   * tema 10 of plans/plan-reunion-juan-18-11). Before, these endpoints asked nothing and the screen was the only gate.
   */
  private assertBusinessKpis(ctx: SrsContext): Promise<void> {
    return this.permissions.assertRolAccion(ctx, ROL_ACCION_REPORT_BUSINESS_KPIS)
  }

  async getBillingKpis(ctx: SrsContext, query: SrsKpiQueryDto): Promise<BillingKpiDto> {
    await this.assertBusinessKpis(ctx)
    return this.repository.getBillingKpis(buildSrsKpiFilter(ctx, query))
  }

  async getUnbilledAging(ctx: SrsContext, query: SrsKpiQueryDto) {
    await this.assertBusinessKpis(ctx)
    return this.repository.getUnbilledAging(buildSrsKpiFilter(ctx, query))
  }

  async getBillingByWeek(ctx: SrsContext, query: SrsKpiQueryDto) {
    await this.assertBusinessKpis(ctx)
    return this.repository.getBillingByWeek(buildSrsKpiFilter(ctx, query))
  }

  /** The modal «WO Not Invoiced by dealer» (A.1): permission 148 and the filter of the card, like getBillingKpis. */
  async getWoNotInvoicedByDealer(ctx: SrsContext, query: SrsKpiQueryDto) {
    await this.assertBusinessKpis(ctx)
    return this.repository.getWoNotInvoicedByDealer(buildSrsKpiFilter(ctx, query))
  }

  async getUnbilledByDealer(ctx: SrsContext, query: SrsKpiQueryDto) {
    await this.assertBusinessKpis(ctx)
    return this.repository.getUnbilledByDealer(buildSrsKpiFilter(ctx, query))
  }

  async getPeriodCollectionKpis(ctx: SrsContext, query: SrsKpiQueryDto) {
    await this.assertBusinessKpis(ctx)
    return this.repository.getPeriodCollectionKpis(buildSrsKpiFilter(ctx, query))
  }

  /** Reports > Income by Dealer: Admin General / Admin Company, or «Report Pro > Income by Dealer» (150). */
  async getIncomeByDealer(ctx: SrsContext, query: SrsKpiQueryDto): Promise<IncomeByDealerDto> {
    await this.permissions.assertRolAccion(ctx, ROL_ACCION_REPORT_INCOME_BY_DEALER)
    const filter = buildSrsKpiFilter(ctx, query)
    const years = await this.repository.getIncomeByDealer(filter, splitRangeByYear(filter.fechaDesde, filter.fechaHasta))
    const grandCents = years.reduce((acc, y) => acc + Math.round(y.total * 100), 0)
    return { years, grandTotal: grandCents / 100 }
  }

  /**
   * Income by Dealer by service (plans/plan-income-by-dealer-por-servicio T2): same permission, filter and
   * years as getIncomeByDealer. The screen asks one dealer and one year per request.
   */
  async getIncomeServicesByDealer(
    ctx: SrsContext,
    query: IncomeByDealerServicesQueryDto,
  ): Promise<IncomeServicesByDealerDto> {
    const { filter, range } = await this.oneDealerOneYear(ctx, query)
    const years = await this.repository.getIncomeServicesByDealer(filter, range, query.withVehicles === true)
    return { years }
  }

  /**
   * The vehicles of one service of the open row (plans/plan-income-by-dealer-ttk-y-autos T3): same permission, filter and
   * «one dealer and one year» as getIncomeServicesByDealer.
   */
  async getIncomeServiceVehicles(ctx: SrsContext, query: IncomeServiceVehiclesQueryDto): Promise<IncomeServiceVehiclesDto> {
    const { filter, range } = await this.oneDealerOneYear(ctx, query)
    return this.repository.getIncomeServiceVehicles(filter, range[0], query.service)
  }

  /** Permission, session filter and one dealer and one calendar year per request, or 400. */
  private async oneDealerOneYear(ctx: SrsContext, query: SrsKpiQueryDto) {
    await this.permissions.assertRolAccion(ctx, ROL_ACCION_REPORT_INCOME_BY_DEALER)
    const filter = buildSrsKpiFilter(ctx, query)
    const range = splitRangeByYear(filter.fechaDesde, filter.fechaHasta)
    // Every dealer of a big company in one request takes minutes and holds the shared pool (§8): one and one.
    if (filter.dealerIds.length !== 1 || range.length !== 1) {
      throw new BadRequestException('Ask one dealer and one calendar year per request')
    }
    return { filter, range }
  }

  /**
   * «Include removed dealers» is shown only when this says there is something to show.
   * Company = the session one (never from the request). Users that do not see every dealer of
   * their company (anyone but Admin General / Admin Company) get false without a query.
   */
  async getRemovedDealersAvailable(
    ctx: SrsContext,
    query: RemovedDealersAvailableQueryDto,
  ): Promise<RemovedDealersAvailableDto> {
    if (!skipDealerRestrictionForRol(ctx.idRol)) {
      return { available: false, dealers: [] }
    }
    const hasFrom = !!query.fechaDesde
    const hasTo = !!query.fechaHasta
    if (hasFrom !== hasTo) {
      throw new BadRequestException('fechaDesde and fechaHasta go together')
    }
    let range: { fechaDesde: string; fechaHasta: string } | null = null
    if (hasFrom) {
      range = { fechaDesde: String(query.fechaDesde).slice(0, 10), fechaHasta: String(query.fechaHasta).slice(0, 10) }
      if (range.fechaDesde > range.fechaHasta) {
        throw new BadRequestException('fechaDesde must be on or before fechaHasta')
      }
    }
    const available = await this.repository.hasRemovedDealersWithMoney(
      ctx.idDealerProvider,
      range,
      parseFilterDateDone(query.filterDateDone),
    )
    if (!available) return { available: false, dealers: [] }
    // The rows to mark: every removed dealer, with or without money in these dates (§5, M1).
    return { available: true, dealers: await this.repository.removedDealersOfProvider(ctx.idDealerProvider) }
  }
}
