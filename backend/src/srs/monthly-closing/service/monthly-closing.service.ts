import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import type { Response } from 'express'

import { UsuarioSrsService } from 'src/features/srs-usuario/service/usuario-srs.service'
import { ContratistaService } from 'src/features/srs-contratista/service/contratista.service'
import { SRS_CONNECTION } from '../../srs.datasource'
import { SrsContext } from '../../auth/srs-auth-context.service'
import {
  ROL_ACCION_REPORT_MONTHLY_CLOSING,
  ROL_ACCION_REPORT_WINDOW_TINT_CLOSING,
  SrsPermissionRepository,
} from '../../auth/srs-permission.repository'
import { BillingKpiRepository } from '../../billing/repository/billing-kpi.repository'
import type { ClosingLineDto } from '../../billing/dto/billing-kpi.dto'
import { PayrollSnapshotKpiRepository } from '../../payroll/repository/payroll-snapshot-kpi.repository'
import { PayrollSourceRepository } from '../../payroll/snapshot/payroll-source.repository'
import { periodsEndingInMonth } from '../../payroll/snapshot/payroll-month-periods'
import type { PayrollPeriod } from '../../payroll/snapshot/payroll-snapshot.types'
import {
  ExpenseReportRepository,
  type ExpenseLineRow,
  type PayrollDeductionRow,
} from '../../expenses/repository/expense-report.repository'
import type { ExpenseListFilter } from '../../expenses/expense-list-filter'
import { SrsKpiFilter, buildSrsKpiFilter } from '../../shared/kpi/srs-kpi-filter'
import { removedDealersProvider } from '../../shared/kpi/srs-kpi-dealer-filter'
import { countRequestedDealersInScope } from '../../shared/kpi/srs-kpi-dealer-scope'
import {
  buildNyStampedExportFilename,
  contentDispositionAttachment,
  XLSX_MIME,
} from '../../punch/punch-export-format'
import { loadDealerNames, loadUserName } from '../../punch/punch-export-lookups'
import {
  ClosingPayPeriodOptionDto,
  ClosingPeriodDto,
  ClosingRowDto,
  ClosingScope,
  CLOSING_SCOPES,
  MonthlyClosingDealerDto,
  MonthlyClosingDto,
  MonthlyClosingQueryDto,
} from '../dto/monthly-closing.dto'
import { MONTHLY_CLOSING_MONTH_ERROR, isValidClosingMonth, monthBounds } from '../dto/monthly-closing-month'
import {
  MONTHLY_CLOSING_PAY_PERIODS_ERROR,
  closingPayPeriodsOf,
  parsePayPeriods,
  resolvePayPeriods,
} from '../dto/monthly-closing-pay-periods'
import {
  TINT_EXPENSE_CATEGORY,
  TINT_ROLE_FRAGMENT,
  TINT_SERVICE_FRAGMENT,
  canonicalPayrollCents,
  fromCents,
  genericQtyOnceAcrossRanges,
  groupClosingByService,
  isTintClosingLine,
  isTintService,
  largestRemainderCents,
  payrollKey,
  profitPct,
  sortTinters,
  toCents,
} from '../monthly-closing-math'
import { buildClosingWorkbook, closingExportPrefix } from '../monthly-closing-export'

/** Todo lo que una consulta del reporte necesita, armado una vez desde la sesión y el pedido. */
export interface ClosingContext {
  scope: ClosingScope
  /** null con «By pay period» (plans/plan-monthly-closing-quincena). */
  month: string | null
  /** Con el mes, el mes; con quincenas, el primer día de la primera y el último de la última. */
  firstDay: string
  lastDay: string
  /**
   * Los días que cuentan Income y Expenses, un rango por consulta: con el mes, uno (el mes, como siempre); con
   * quincenas, uno por quincena elegida, también si son seguidas (el redondeo de las Generic es por rango, §2.1.1).
   */
  ranges: { from: string; to: string }[]
  /** «By pay period»: las quincenas elegidas (las mismas de `periods`); null con el mes. */
  payPeriods: PayrollPeriod[] | null
  filter: SrsKpiFilter
  expenseFilter: ExpenseListFilter
  periods: PayrollPeriod[]
  /**
   * Window Tint Closing: los tinteros (tintersOf); null = todos los empleados. Acotan el Payroll y las WO del
   * Income (las asignadas a uno de ellos).
   */
  employeeIds: number[] | null
  showWithoutDealer: boolean
  /**
   * Payroll deduction (plans/plan-expense-payroll-descuento): solo una sesión interna los ve (regla 10). Con una externa
   * el reporte sale como antes, sin restarlos ni sumarlos.
   */
  withPayrollDeductions: boolean
}

export interface PayrollEmployeeLine {
  idDealer: number | null
  /** El empleado (para restarle su Payroll deduction); no va al DTO. */
  idUsuario: number
  periodoDesde: string
  periodoHasta: string
  employee: string
  position: string
  cents: number
}

/**
 * Un Payroll deduction ya en su quincena, con los centavos que cuenta en este reporte: en Monthly Closing, el monto
 * entero; en Window Tint Closing, hasta lo que le queda al tintero ahí (P3 del plan, un tope por tintero, dealer y
 * quincena, repartido entre sus expenses por fecha e id).
 */
export interface AppliedPayrollDeduction extends PayrollDeductionRow {
  periodoDesde: string
  periodoHasta: string
  cents: number
}

/**
 * Window Tint Closing (P3): reparte el tope de cada tintero, dealer y quincena entre sus descuentos, en orden de fecha e
 * id. `available` da los centavos que le quedan a cada clave `dealer|período|empleado`.
 */
export function capPayrollDeductions(
  rows: readonly Omit<AppliedPayrollDeduction, 'cents'>[],
  available: (key: string) => number,
): AppliedPayrollDeduction[] {
  const left = new Map<string, number>()
  const sorted = [...rows].sort((a, b) => a.ticketDate.localeCompare(b.ticketDate) || a.id - b.id)
  return sorted.map((r) => {
    const key = `${payrollKey(r.dealerId, r.periodoDesde)}|${r.idEmployee}`
    const rest = left.has(key) ? (left.get(key) as number) : Math.max(0, available(key))
    const cents = Math.min(toCents(Number(r.amount)), rest)
    left.set(key, rest - cents)
    return { ...r, cents }
  })
}

export interface IncomeLine extends ClosingLineDto {
  cents: number
  /** Window Tint Closing: «tint» en el nombre del servicio (siempre true: solo entran esos); null en el Monthly Closing. */
  tint: boolean | null
  /** Solo con incomeLines(cc, { withTinter: true }) en el tint: el tintero de la línea; null = Without tinter. */
  tinterId?: number | null
}

/**
 * Lo que se le resta al Payroll que contó el snapshot (reunión con Juan 18/11):
 *  - Window Tint Closing (tema 6, D10): el piecework de los servicios sin «tint» de cada tintero;
 *  - los dos cierres (tema 4, D6): el piecework que está en una expense Piecework activa (cuenta en Expenses).
 * `byKey`: centavos por `dealer|período` (payrollKey), con el tax; `byEmployee`: monto + tax por
 * `dealer|período|empleado`, en dólares, como amountsByDealerEmployeeForPeriods.
 */
export interface PayrollDeduction {
  byKey: Map<string, number>
  byEmployee: Map<string, number>
}

/** Nombre de antes (tema 6): la misma forma. */
export type NonTintDeduction = PayrollDeduction

const NO_DEDUCTION: PayrollDeduction = { byKey: new Map(), byEmployee: new Map() }

/** Una fila de piecework a restar, ya en su período. */
interface DeductionRow {
  idDealer: number
  idUsuario: number
  periodoDesde: string
  piecework: number
  payrollTax: number | null
}

/**
 * Las filas a restar, con el tax como lo calcula el snapshot (payroll-period.calculator): solo los empleados con
 * `payroll_tax = 1` pagan el % de la empresa.
 */
export function deductionOf(rows: readonly DeductionRow[], taxPct: number): PayrollDeduction {
  const monto = new Map<string, number>()
  const tax = new Map<string, number>()
  const byEmployee = new Map<string, number>()
  for (const r of rows) {
    const key = payrollKey(r.idDealer, r.periodoDesde)
    const t = r.payrollTax === 1 && taxPct > 0 ? (r.piecework * taxPct) / 100 : 0
    monto.set(key, (monto.get(key) ?? 0) + r.piecework)
    tax.set(key, (tax.get(key) ?? 0) + t)
    const ek = `${key}|${r.idUsuario}`
    byEmployee.set(ek, (byEmployee.get(ek) ?? 0) + r.piecework + t)
  }
  const byKey = new Map<string, number>()
  for (const [key, m] of monto) byKey.set(key, toCents(m) + toCents(tax.get(key) ?? 0))
  return { byKey, byEmployee }
}

/** Las dos deducciones juntas (cada una ya en centavos por clave). */
export function mergeDeductions(a: PayrollDeduction, b: PayrollDeduction): PayrollDeduction {
  if (!b.byKey.size && !b.byEmployee.size) return a
  if (!a.byKey.size && !a.byEmployee.size) return b
  const byKey = new Map(a.byKey)
  for (const [k, v] of b.byKey) byKey.set(k, (byKey.get(k) ?? 0) + v)
  const byEmployee = new Map(a.byEmployee)
  for (const [k, v] of b.byEmployee) byEmployee.set(k, (byEmployee.get(k) ?? 0) + v)
  return { byKey, byEmployee }
}

export interface ExpenseLine {
  date: string
  dealerId: number
  dealer: string
  vendor: string
  category: string
  cents: number
  notes: string
  /** «By pay period»: la quincena en que cuenta la línea (Piecework: la de sus WO); null con el mes. */
  periodDesde: string | null
  periodHasta: string | null
}

/**
 * Monthly Closing y Window Tint Closing (plans/plan-monthly-closing/PLAN.md T4, plans/plan-reporte-tint/PLAN.md
 * T1–T5). No lee ninguna tabla por su cuenta: Income lo da billing, Payroll el snapshot, Expenses el dueño de
 * EXP_EXPENSE y los tinteros y los vendors srs-usuario. La empresa sale siempre de la sesión.
 */
@Injectable()
export class MonthlyClosingService {
  constructor(
    @Inject(SrsPermissionRepository) private readonly permissions: SrsPermissionRepository,
    @Inject(BillingKpiRepository) private readonly billing: BillingKpiRepository,
    @Inject(PayrollSnapshotKpiRepository) private readonly payroll: PayrollSnapshotKpiRepository,
    @Inject(PayrollSourceRepository) private readonly payrollSource: PayrollSourceRepository,
    @Inject(ExpenseReportRepository) private readonly expenses: ExpenseReportRepository,
    @Inject(UsuarioSrsService) private readonly usuarios: UsuarioSrsService,
    @Inject(ContratistaService) private readonly contratistas: ContratistaService,
    @InjectDataSource(SRS_CONNECTION) private readonly srs: DataSource,
  ) {}

  async getSummary(ctx: SrsContext, query: MonthlyClosingQueryDto): Promise<MonthlyClosingDto> {
    const cc = await this.prepare(ctx, query, query.idDealer)
    const summary = await this.summary(cc)
    return { scope: cc.scope, month: cc.month, ...summary }
  }

  async getDealer(ctx: SrsContext, idDealer: number, query: MonthlyClosingQueryDto): Promise<MonthlyClosingDealerDto> {
    if (!Number.isInteger(idDealer) || idDealer < 0) throw new BadRequestException('Invalid dealer')
    // 0 = Without dealer: solo Payroll, solo quien ve toda la empresa.
    const cc = await this.prepare(ctx, query, idDealer === 0 ? query.idDealer : String(idDealer))
    if (idDealer === 0) {
      if (!cc.showWithoutDealer) throw new ForbiddenException('Forbidden')
      const payroll = await this.payrollLines(cc, 'none')
      return {
        dealerId: 0,
        dealer: 'Without dealer',
        income: [],
        byService: cc.scope === 'tint' ? [] : null,
        payroll: payroll.map(toPayrollDto),
        expenses: [],
      }
    }
    await this.assertDealerInScope(cc.filter, idDealer)
    const tint = cc.scope === 'tint'
    const [allIncome, allPayroll, allExpenses, names] = await Promise.all([
      this.incomeLines(cc, { withTinter: tint }),
      this.payrollLines(cc, idDealer),
      this.expenseLines(cc),
      this.payroll.dealerNames(ctx.idDealerProvider, [idDealer]),
    ])
    // Solo las líneas del dealer abierto (plans/plan-wtc-by-service-tinteros T2.5): con «Include removed dealers» el
    // filtro de un dealer trae también las de los dealers borrados (srs-kpi-dealer-filter), en Income, Payroll y
    // Expenses. Así el detalle suma lo mismo que su fila, que el resumen arma por dealer.
    const income = allIncome.filter((l) => l.dealerId === idDealer)
    const payroll = allPayroll.filter((p) => p.idDealer === idDealer)
    const expenses = allExpenses.filter((e) => e.dealerId === idDealer)
    const byService = groupClosingByService(income, cc.scope)
    const tinterIds = [...new Set(byService.flatMap((r) => r.tinters.map((t) => t.idUsuario)))].filter(
      (id): id is number => id !== null,
    )
    const cards = new Map(
      (tint && tinterIds.length ? await this.usuarios.employeeCardsByIds(ctx.idDealerProvider, tinterIds) : []).map(
        (c) => [c.id, c],
      ),
    )
    const nameOf = (id: number) => cards.get(id)?.name ?? ''
    return {
      dealerId: idDealer,
      dealer: names.get(idDealer) ?? '',
      income: income.map((l) => ({
        nro: l.nro,
        dateFrom: l.dateFrom,
        dateTo: l.dateTo,
        department: l.department,
        service: l.service,
        qty: l.qty,
        total: fromCents(l.cents),
        tint: l.tint,
      })),
      // Los dos cierres (Monthly Closing desde el cambio de alcance del 10/12); los tinteros, solo en el tint.
      byService: byService.map((r) => ({
        kind: r.kind,
        department: r.department,
        service: r.service,
        vehicles: r.vehicles,
        amount: fromCents(r.cents),
        tint: r.tint,
        tinters: sortTinters(r.tinters, nameOf).map((t) => {
          const card = t.idUsuario === null ? undefined : cards.get(t.idUsuario)
          return {
            idUsuario: t.idUsuario,
            name: card?.name ?? '',
            thumbnailUuid: card?.thumbnailUuid ?? null,
            logoImg: card?.logoImg ?? null,
            vehicles: t.vehicles,
            amount: fromCents(t.cents),
          }
        }),
      })),
      payroll: payroll.map(toPayrollDto),
      expenses: expenses.map((e) => ({
        date: e.date,
        vendor: e.vendor,
        category: e.category,
        amount: fromCents(e.cents),
        notes: e.notes,
        periodDesde: e.periodDesde,
        periodHasta: e.periodHasta,
      })),
    }
  }

  async export(ctx: SrsContext, query: MonthlyClosingQueryDto, res: Response): Promise<void> {
    const cc = await this.prepare(ctx, query, query.idDealer)
    // Report Info nombra los dealers pedidos con GET_DEALER_NAME_BY_PROVIDER, que no mira el alcance: como el export
    // de Production vs Goal (production-kpi.service.ts), todos tienen que ser de la empresa y visibles para el usuario.
    await this.assertDealersInScope(cc.filter)
    const generatedAt = new Date()
    const [summary, income, payroll, withoutDealerPayroll, expenses, generatedBy, activeDealers] = await Promise.all([
      this.summary(cc),
      this.incomeLines(cc),
      this.payrollLines(cc, 'all'),
      cc.showWithoutDealer ? this.payrollLines(cc, 'none') : Promise.resolve([] as PayrollEmployeeLine[]),
      this.expenseLines(cc),
      loadUserName(this.srs, ctx.idUsuario),
      this.payroll.activeDealerIds(ctx.idDealerProvider),
    ])
    const requested = [...new Set(cc.filter.dealerIds)]
    const allDealers = activeDealers.length > 0 && activeDealers.every((id) => requested.includes(id))
    const dealerFilterNames = allDealers ? [] : await loadDealerNames(this.srs, ctx.idDealerProvider, requested)
    const dealerIds = [
      ...new Set([...income.map((l) => l.dealerId), ...payroll.map((p) => p.idDealer ?? 0), ...expenses.map((e) => e.dealerId)]),
    ]
    const names = await this.payroll.dealerNames(ctx.idDealerProvider, dealerIds.filter((id) => id > 0))
    const removed = new Set(summary.rows.filter((r) => r.removed).map((r) => r.dealerId))

    const workbook = buildClosingWorkbook({
      scope: cc.scope,
      month: cc.month,
      payPeriodMode: cc.payPeriods !== null,
      generatedAt,
      generatedBy,
      dealersLabel: allDealers ? 'All' : dealerFilterNames.join(', '),
      includeRemovedDealers: removedDealersProvider(cc.filter) != null,
      removedWithRows: summary.rows.filter((r) => r.removed).map((r) => r.dealer),
      periods: summary.periods,
      summary,
      income,
      payroll: [...payroll, ...withoutDealerPayroll],
      expenses,
      dealerName: (id) => (id === 0 ? 'Without dealer' : names.get(id) ?? ''),
      isRemoved: (id) => removed.has(id),
    })

    res.setHeader('Content-Type', XLSX_MIME)
    res.setHeader(
      'Content-Disposition',
      contentDispositionAttachment(
        buildNyStampedExportFilename(closingExportPrefix(cc.scope, cc.month, cc.payPeriods), generatedAt),
      ),
    )
    await workbook.xlsx.write(res)
  }

  /**
   * La lista del combo de «By pay period» (plans/plan-monthly-closing-quincena §2.1.3): las quincenas de la empresa de
   * la sesión, de la más nueva a la más vieja. Mismo permiso que el reporte, antes de leer nada.
   */
  async getPayPeriods(ctx: SrsContext, scope: ClosingScope): Promise<ClosingPayPeriodOptionDto[]> {
    await this.assertAccess(ctx, scope)
    const provider = await this.payrollSource.getProvider(ctx.idDealerProvider)
    const list = await closingPayPeriodsOf(this.payrollSource, provider)
    return [...list].reverse().map((p) => ({ desde: p.desde, hasta: p.hasta }))
  }

  /** Cada reporte, su permiso, y los dos el módulo «Closing reports» de la empresa. */
  private async assertAccess(ctx: SrsContext, scope: ClosingScope): Promise<void> {
    // Cada reporte, su permiso (tema 10 de plans/plan-reunion-juan-18-11), y los dos el módulo «Closing reports» de la
    // empresa (D17): sin el módulo, 403 aunque sea admin.
    await this.permissions.assertRolAccion(
      ctx,
      scope === 'tint' ? ROL_ACCION_REPORT_WINDOW_TINT_CLOSING : ROL_ACCION_REPORT_MONTHLY_CLOSING,
    )
    await this.contratistas.assertCompanyModule(ctx, 'closingReports')
  }

  /**
   * El mes, o las quincenas elegidas (plans/plan-monthly-closing-quincena §2.1.1): con `payPeriods`, el mes no se mira;
   * sin `payPeriods`, el mes es obligatorio, como siempre.
   */
  private async resolvePeriodSelection(
    ctx: SrsContext,
    query: MonthlyClosingQueryDto,
  ): Promise<{ month: string; payPeriods: null } | { month: null; payPeriods: PayrollPeriod[] }> {
    if (query.payPeriods === undefined || query.payPeriods === null) {
      if (!isValidClosingMonth(query.month)) {
        throw new BadRequestException({ message: MONTHLY_CLOSING_MONTH_ERROR, field: 'month' })
      }
      return { month: query.month, payPeriods: null }
    }
    const parsed = parsePayPeriods(query.payPeriods)
    if (!parsed.ok) throw new BadRequestException({ message: parsed.error, field: 'payPeriods' })
    const provider = await this.payrollSource.getProvider(ctx.idDealerProvider)
    const chosen = resolvePayPeriods(await closingPayPeriodsOf(this.payrollSource, provider), parsed.desdes)
    if (!chosen) throw new BadRequestException({ message: MONTHLY_CLOSING_PAY_PERIODS_ERROR, field: 'payPeriods' })
    return { month: null, payPeriods: chosen }
  }

  /** Permiso, mes o quincenas, alcance y filtros: todo lo que valida el pedido. */
  private async prepare(ctx: SrsContext, query: MonthlyClosingQueryDto, idDealer: string): Promise<ClosingContext> {
    const scope: ClosingScope = query.scope ?? 'all'
    if (!CLOSING_SCOPES.includes(scope)) throw new BadRequestException({ message: 'Invalid scope', field: 'scope' })
    await this.assertAccess(ctx, scope)
    const selection = await this.resolvePeriodSelection(ctx, query)
    const payPeriods = selection.payPeriods
    const { firstDay, lastDay } = payPeriods
      ? { firstDay: payPeriods[0].desde, lastDay: payPeriods[payPeriods.length - 1].hasta }
      : monthBounds(selection.month as string)
    // includeZero fijo: el Closing trae las líneas de $0 (T1 de MC, v5); WO por fecha de alta.
    const filter = buildSrsKpiFilter(ctx, {
      fechaDesde: firstDay,
      fechaHasta: lastDay,
      idDealer,
      includeZero: true,
      filterDateDone: false,
      includeRemovedDealers: query.includeRemovedDealers,
    })
    // Los vendors cuentan en Payroll como cualquier empleado (tema 4): lo que está en una expense Piecework se resta.
    const [periods, employeeIds] = await Promise.all([
      payPeriods ? Promise.resolve(payPeriods) : periodsEndingInMonth(this.payrollSource, ctx.idDealerProvider, firstDay, lastDay),
      scope === 'tint' ? this.tintersOf(ctx.idDealerProvider) : Promise.resolve(null),
    ])
    return {
      scope,
      month: selection.month,
      firstDay,
      lastDay,
      ranges: payPeriods ? payPeriods.map((p) => ({ from: p.desde, to: p.hasta })) : [{ from: firstDay, to: lastDay }],
      payPeriods,
      filter,
      expenseFilter: {
        idDealerProvider: filter.idDealerProvider,
        idUsuario: filter.idUsuario,
        skipDealerRestriction: filter.skipDealerRestriction,
        dealerIds: filter.dealerIds,
        includeRemovedDealers: filter.includeRemovedDealers,
        from: firstDay,
        to: lastDay,
        deleted: false,
        // Payroll deduction: no entran por esta lectura sino por su quincena (payrollDeductions); las Piecework sí.
        excludePayrollDeduction: true,
        ...(scope === 'tint' ? { categoryNameIs: TINT_EXPENSE_CATEGORY } : {}),
      },
      periods,
      employeeIds,
      showWithoutDealer: filter.skipDealerRestriction,
      withPayrollDeductions: !(await this.permissions.isExternalSession(ctx)),
    }
  }

  /**
   * Regla única de «tintero» (reunión con Juan 18/11, D14): empleado de la empresa con un rol que tiene «tint» en el
   * nombre (srs-usuario), sin mirar su tipo de pago. Es la misma regla del Payroll Report del legacy
   * (PayrollTintsPieceworkDao::TINT_ROLE_NAME_LIKE). La usan el Income (WO asignadas), el Payroll y «Without dealer».
   */
  private async tintersOf(idDealerProvider: number): Promise<number[]> {
    const ids = await this.usuarios.idsWithRoleNameLike(idDealerProvider, TINT_ROLE_FRAGMENT)
    return [...new Set(ids)].sort((a, b) => a - b)
  }

  private readonly deductions = new WeakMap<ClosingContext, Promise<PayrollDeduction>>()

  /**
   * Lo que se le resta al Payroll del snapshot, por dealer, período y empleado, con el tax como lo calcula el snapshot
   * y solo en los días que el snapshot ya calculó (periodCoverage; un día sin calcular no se resta):
   *  - Window Tint Closing (tema 6, D10): el piecework de los servicios sin «tint» de cada tintero;
   *  - los dos cierres (tema 4, D6): el piecework que está en una expense Piecework activa. En Tint, solo el de los
   *    servicios con «tint» de los tinteros: el de los demás servicios ya lo saca el tema 6 (R1).
   * Una vez por pedido.
   */
  private payrollDeduction(cc: ClosingContext): Promise<PayrollDeduction> {
    if (!cc.periods.length) return Promise.resolve(NO_DEDUCTION)
    let pending = this.deductions.get(cc)
    if (!pending) {
      pending = this.computePayrollDeduction(cc)
      this.deductions.set(cc, pending)
    }
    return pending
  }

  private async computePayrollDeduction(cc: ClosingContext): Promise<PayrollDeduction> {
    const tint = cc.scope === 'tint'
    if (tint && !cc.employeeIds?.length) return NO_DEDUCTION
    const idProvider = cc.filter.idDealerProvider
    const [provider, coverage] = await Promise.all([
      this.payrollSource.getProvider(idProvider),
      this.payroll.periodCoverage(idProvider, cc.periods.map((p) => p.desde)),
    ])
    const taxPct = provider && provider.payrollTaxPct > 0 ? provider.payrollTaxPct : 0
    const until = (p: PayrollPeriod): string | null => {
      const covered = coverage.get(p.desde)
      if (!covered) return null
      return covered < p.hasta ? covered : p.hasta
    }

    // De a una quincena (plans/plan-monthly-closing-quincena §2.1.2): con «By pay period» pueden ser hasta 24 y el pool
    // `srs` tiene 5 conexiones. Con el mes son las mismas 2 consultas de antes, con el mismo resultado.
    const nonTint: DeductionRow[] = []
    if (tint) {
      for (const p of cc.periods) {
        const end = until(p)
        if (!end) continue
        const rows = await this.payrollSource.nonTintPieceworkRows(idProvider, cc.employeeIds ?? [], p.desde, end, TINT_SERVICE_FRAGMENT)
        for (const r of rows) nonTint.push({ ...r, periodoDesde: p.desde })
      }
    }

    const desde = cc.periods.reduce((m, p) => (p.desde < m ? p.desde : m), cc.periods[0].desde)
    const hasta = cc.periods.reduce((m, p) => (p.hasta > m ? p.hasta : m), cc.periods[0].hasta)
    const inExpenses = await this.expenses.pieceworkInExpenses(
      idProvider,
      desde,
      hasta,
      tint ? { employeeIds: cc.employeeIds, serviceLike: TINT_SERVICE_FRAGMENT } : {},
    )
    const pieceworkRows: DeductionRow[] = []
    for (const r of inExpenses) {
      const p = cc.periods.find((x) => r.workDate >= x.desde && r.workDate <= x.hasta)
      const end = p ? until(p) : null
      if (!p || !end || r.workDate > end) continue
      pieceworkRows.push({ idDealer: r.idDealer, idUsuario: r.idUsuario, periodoDesde: p.desde, piecework: r.amount, payrollTax: r.payrollTax })
    }
    return mergeDeductions(deductionOf(nonTint, taxPct), deductionOf(pieceworkRows, taxPct))
  }

  private readonly payrollDeductionCache = new WeakMap<ClosingContext, Promise<AppliedPayrollDeduction[]>>()

  /**
   * Payroll deduction (plans/plan-expense-payroll-descuento): los descuentos que cuentan, cada uno en la quincena de
   * `cc.periods` que contiene su fecha (P2: cuentan en la quincena en que se descuentan, también en Expenses), esté o
   * no calculada por el snapshot. Se restan del Payroll después de los pisos de hoy, enteros (regla 8: nunca
   * se reparten en otros empleados ni se pierden), y suman en Expenses. En Window Tint Closing, solo los de los tinteros
   * y hasta lo que le queda a cada uno (P3). Una vez por pedido.
   */
  private payrollDeductions(cc: ClosingContext): Promise<AppliedPayrollDeduction[]> {
    if (!cc.withPayrollDeductions || !cc.periods.length) return Promise.resolve([])
    let pending = this.payrollDeductionCache.get(cc)
    if (!pending) {
      pending = this.computePayrollDeductions(cc)
      this.payrollDeductionCache.set(cc, pending)
    }
    return pending
  }

  private async computePayrollDeductions(cc: ClosingContext): Promise<AppliedPayrollDeduction[]> {
    const tint = cc.scope === 'tint'
    if (tint && !cc.employeeIds?.length) return []
    const desde = cc.periods.reduce((m, p) => (p.desde < m ? p.desde : m), cc.periods[0].desde)
    const hasta = cc.periods.reduce((m, p) => (p.hasta > m ? p.hasta : m), cc.periods[0].hasta)
    const rows = await this.expenses.payrollDeductionRows(cc.expenseFilter, desde, hasta, tint ? cc.employeeIds : null)
    // Toda quincena elegida, calculada o no (regla 8: un descuento nunca se pierde; review de código, G5): sin snapshot,
    // el renglón del empleado queda negativo. En Window Tint Closing el tope del tintero lo deja en 0.
    const placed: Omit<AppliedPayrollDeduction, 'cents'>[] = []
    for (const r of rows) {
      const p = cc.periods.find((x) => r.ticketDate >= x.desde && r.ticketDate <= x.hasta)
      if (!p) continue
      placed.push({ ...r, periodoDesde: p.desde, periodoHasta: p.hasta })
    }
    if (!tint) return placed.map((r) => ({ ...r, cents: toCents(Number(r.amount)) }))
    const base = await this.basePayrollLines(cc, 'all')
    const left = new Map<string, number>()
    for (const l of base) {
      const key = `${payrollKey(l.idDealer, l.periodoDesde)}|${l.idUsuario}`
      left.set(key, (left.get(key) ?? 0) + l.cents)
    }
    return capPayrollDeductions(placed, (key) => left.get(key) ?? 0)
  }

  /** Un dealer se abre solo si es de la empresa y, para un usuario restringido, RESTRICTION_DEALER_V2 lo deja ver. */
  private async assertDealerInScope(filter: SrsKpiFilter, idDealer: number): Promise<void> {
    await this.assertDealersInScope({ ...filter, dealerIds: [idDealer] })
  }

  private async assertDealersInScope(filter: SrsKpiFilter): Promise<void> {
    if ((await countRequestedDealersInScope(this.srs, filter)) !== new Set(filter.dealerIds).size) {
      throw new ForbiddenException('One or more dealers are outside your scope.')
    }
  }

  private async summary(cc: ClosingContext): Promise<Omit<MonthlyClosingDto, 'scope' | 'month'>> {
    const periodDesdes = cc.periods.map((p) => p.desde)
    const tint = cc.scope === 'tint'
    const byPayPeriod = cc.payPeriods !== null
    // Con «By pay period», Income y Expenses se piden una vez por quincena y se suman (§2.1.2); con el mes, un solo
    // rango: las mismas consultas de siempre.
    const [incomeByDealer, tintLines, payrollRows, expenseRows, coverage, deduction, pieceworkTint, payrollDeductions] = await Promise.all([
      tint ? Promise.resolve(null) : this.perRange(cc, (r) => this.billing.incomeByDealerForRange(r.filter)),
      tint ? this.incomeLines(cc) : Promise.resolve(null),
      this.payroll.amountsByDealerPeriodType(cc.filter, periodDesdes, cc.showWithoutDealer, cc.employeeIds),
      // Con quincenas, sin las Piecework (van por sus WO, abajo): `type: 'regular'`, que ya existe.
      this.perRange(cc, (r) =>
        this.expenses.amountsByDealer(byPayPeriod ? { ...r.expenseFilter, type: 'regular' } : r.expenseFilter),
      ),
      this.payroll.periodCoverage(cc.filter.idDealerProvider, periodDesdes),
      this.payrollDeduction(cc),
      // Con quincenas, la expense Piecework va por la fecha y el dealer de sus WO (D3), en los dos cierres.
      byPayPeriod ? this.pieceworkExpenseLinesByWorkDate(cc) : this.pieceworkTintExpenseLines(cc),
      this.payrollDeductions(cc),
    ])

    type Acc = { income: number; payroll: number; expenses: number; accident: number; vehicles: number }
    const acc = new Map<number, Acc>()
    const at = (id: number): Acc => {
      let a = acc.get(id)
      if (!a) {
        a = { income: 0, payroll: 0, expenses: 0, accident: 0, vehicles: 0 }
        acc.set(id, a)
      }
      return a
    }
    if (incomeByDealer) {
      for (const byDealer of incomeByDealer) for (const [id, r] of byDealer) at(id).income += toCents(r.income)
    }
    if (tintLines) {
      for (const l of tintLines) {
        const a = at(l.dealerId)
        a.income += l.cents
        // Vehicles: la Qty de los servicios de tint (los únicos que entran).
        a.vehicles += l.qty
      }
    }
    let withoutDealerCents = 0
    for (const [key, cents] of tintPayrollCents(canonicalPayrollCents(payrollRows), deduction)) {
      const [dealer] = key.split('|')
      if (dealer === 'none') withoutDealerCents += cents
      else at(Number(dealer)).payroll += cents
    }
    for (const r of expenseRows.flat()) {
      const a = at(r.dealerId)
      a.expenses += toCents(Number(r.total))
      a.accident += toCents(Number(r.accidentTotal))
    }
    // Window Tint Closing (tema 4): de las expenses Piecework de los tinteros, la parte de servicios «tint». Con
    // quincenas, en los dos cierres: las expenses Piecework por sus WO (en tint, solo la parte «tint» de los tinteros).
    for (const l of pieceworkTint) at(l.dealerId).expenses += toCents(Number(l.amount))
    // Payroll deduction (plans/plan-expense-payroll-descuento): resta del Payroll del dealer (después de los pisos, aunque
    // no tenga payroll en esa quincena) y suma lo mismo en Expenses: el Profit no cambia. La columna Accident, si su
    // categoría es Accident (como amountsByDealer).
    for (const d of payrollDeductions) {
      const a = at(d.dealerId)
      a.payroll -= d.cents
      a.expenses += d.cents
      if (d.isAccident) a.accident += d.cents
    }

    const ids = [...acc.keys()].filter((id) => {
      const a = acc.get(id) as Acc
      return a.income !== 0 || a.payroll !== 0 || a.expenses !== 0 || a.vehicles !== 0
    })
    const removedOf = removedDealersProvider(cc.filter)
    const [names, removed] = await Promise.all([
      this.payroll.dealerNames(cc.filter.idDealerProvider, ids),
      removedOf != null ? this.billing.removedDealersOfProvider(removedOf) : Promise.resolve([]),
    ])
    const removedIds = new Set(removed.map((d) => d.dealerId))

    const toRow = (dealerId: number, dealer: string, a: Acc): ClosingRowDto => {
      const profit = a.income - a.payroll - a.expenses
      return {
        dealerId,
        dealer,
        removed: removedIds.has(dealerId),
        vehicles: tint ? a.vehicles : null,
        income: fromCents(a.income),
        payroll: fromCents(a.payroll),
        expenses: fromCents(a.expenses),
        profit: fromCents(profit),
        pct: profitPct(profit, a.income),
        accident: tint ? null : fromCents(a.accident),
      }
    }
    const rows = ids
      .map((id) => toRow(id, names.get(id) ?? '', acc.get(id) as Acc))
      .sort((a, b) => a.dealer.localeCompare(b.dealer))
    const totalAcc = [...ids].reduce<Acc>(
      (t, id) => {
        const a = acc.get(id) as Acc
        return {
          income: t.income + a.income,
          payroll: t.payroll + a.payroll,
          expenses: t.expenses + a.expenses,
          accident: t.accident + a.accident,
          vehicles: t.vehicles + a.vehicles,
        }
      },
      // Quien ve «Without dealer» la tiene también en el Total: si no, el Total del Payroll y su Profit/Loss
      // quedaban sin esos sueldos (reunión con Juan 18/11, D9: era un bug).
      {
        income: 0,
        payroll: cc.showWithoutDealer ? withoutDealerCents : 0,
        expenses: 0,
        accident: 0,
        vehicles: 0,
      },
    )
    // La fila sale siempre para quien la ve, también en $0: así se sabe que no hubo sueldos sin dealer (D15).
    const withoutDealer =
      cc.showWithoutDealer
        ? {
            ...toRow(0, 'Without dealer', {
              income: 0,
              payroll: withoutDealerCents,
              expenses: 0,
              accident: 0,
              vehicles: 0,
            }),
            vehicles: null,
            accident: null,
          }
        : null

    return {
      rows,
      total: { ...toRow(-1, 'Total', totalAcc), removed: false },
      withoutDealer,
      periods: cc.periods.map((p) => periodStatus(p, coverage.get(p.desde))),
    }
  }

  /**
   * Líneas del Closing del filtro. En el alcance tint: de las WO asignadas a un tintero, solo los servicios con
   * «tint», y lo demás que deja isTintClosingLine (tema 6).
   */
  async incomeLines(cc: ClosingContext, opts: { withTinter?: boolean } = {}): Promise<IncomeLine[]> {
    const tint = cc.scope === 'tint'
    // withTinter (solo tint, solo el detalle): el tintero de cada línea de WO, en la misma consulta (T2 de
    // plans/plan-wtc-by-service-tinteros). El resumen y el export no lo piden: su SQL no cambia.
    const withTinter = tint && opts.withTinter === true
    // Una consulta por rango (con quincenas, una por quincena, §2.1.2), concatenadas: el detalle, By service y el
    // Excel suman lo mismo que la fila. La Qty de una línea libre de Generic que cruza quincenas cuenta una vez (G1).
    const lines = genericQtyOnceAcrossRanges(
      await this.perRange(cc, (r) =>
        this.billing.incomeLinesForRange(
          r.filter,
          tint ? { assignedTo: cc.employeeIds ?? [], ...(withTinter ? { withTinter: true } : {}) } : {},
        ),
      ),
    )
    return lines
      .filter((l) => !tint || isTintClosingLine(l))
      .map((l) => ({
        ...l,
        cents: toCents(l.amount),
        tint: tint ? isTintService(l.service) : null,
        // Las Generic con «tint» no tienen WO ni tintero: «Without tinter» (null).
        ...(withTinter ? { tinterId: l.kind === 'wo' || l.kind === 'woUnbilled' ? (l.idTinter ?? null) : null } : {}),
      }))
      .sort(
        (a, b) =>
          a.dealerId - b.dealerId ||
          a.dateFrom.localeCompare(b.dateFrom) ||
          a.nro.localeCompare(b.nro) ||
          a.service.localeCompare(b.service),
      )
  }

  /**
   * Filas por empleado y período: cada dealer y período suma su importe canónico (mayor resto, T2 de MC).
   * `dealer`: un id, 'all' (los del filtro) o 'none' (sin dealer).
   */
  async payrollLines(cc: ClosingContext, dealer: number | 'all' | 'none'): Promise<PayrollEmployeeLine[]> {
    const [base, deductions] = await Promise.all([
      this.basePayrollLines(cc, dealer),
      dealer === 'none' ? Promise.resolve([] as AppliedPayrollDeduction[]) : this.payrollDeductions(cc),
    ])
    if (!deductions.length) return base
    // Payroll deduction: a cada empleado se le resta el suyo, entero; si no tiene línea en ese dealer y quincena
    // (se le corrigieron las ponchadas después de cargarlo), aparece con su línea negativa (regla 8 del plan).
    const out = base.map((l) => ({ ...l }))
    const index = new Map(out.map((l) => [`${payrollKey(l.idDealer, l.periodoDesde)}|${l.idUsuario}`, l]))
    for (const d of deductions) {
      if (typeof dealer === 'number' && d.dealerId !== dealer) continue
      if (!d.cents) continue
      const key = `${payrollKey(d.dealerId, d.periodoDesde)}|${d.idEmployee}`
      const line = index.get(key)
      if (line) {
        line.cents -= d.cents
      } else {
        const created: PayrollEmployeeLine = {
          idDealer: d.dealerId,
          idUsuario: d.idEmployee,
          periodoDesde: d.periodoDesde,
          periodoHasta: d.periodoHasta,
          employee: d.employee,
          position: '',
          cents: -d.cents,
        }
        out.push(created)
        index.set(key, created)
      }
    }
    return out.sort(
      (a, b) =>
        (a.idDealer ?? 0) - (b.idDealer ?? 0) ||
        a.periodoDesde.localeCompare(b.periodoDesde) ||
        a.employee.localeCompare(b.employee),
    )
  }

  /** Las líneas del Payroll antes de los Payroll deduction (lo de siempre: pisos y mayor resto). */
  private async basePayrollLines(cc: ClosingContext, dealer: number | 'all' | 'none'): Promise<PayrollEmployeeLine[]> {
    const periodDesdes = cc.periods.map((p) => p.desde)
    const filter = typeof dealer === 'number' ? { ...cc.filter, dealerIds: [dealer] } : cc.filter
    const [rawEmployees, typeRows, deduction] = await Promise.all([
      this.payroll.amountsByDealerEmployeeForPeriods(filter, periodDesdes, dealer, cc.employeeIds),
      this.payroll.amountsByDealerPeriodType(filter, periodDesdes, dealer === 'none', cc.employeeIds),
      dealer === 'none' ? Promise.resolve(NO_DEDUCTION) : this.payrollDeduction(cc),
    ])
    const canonical = tintPayrollCents(
      canonicalPayrollCents(
        dealer === 'none' ? typeRows.filter((r) => r.idDealer === null) : typeRows.filter((r) => r.idDealer !== null),
      ),
      deduction,
    )
    // Window Tint Closing: a cada tintero se le resta lo de sus servicios sin «tint», con piso en 0 (tema 6).
    const employees = rawEmployees.map((e) => {
      const minus = deduction.byEmployee.get(`${payrollKey(e.idDealer, e.periodoDesde)}|${e.idUsuario}`) ?? 0
      return minus ? { ...e, amount: Math.max(0, e.amount - minus) } : e
    })
    const groups = new Map<string, typeof employees>()
    for (const e of employees) {
      const key = payrollKey(e.idDealer, e.periodoDesde)
      groups.set(key, [...(groups.get(key) ?? []), e])
    }
    const out: PayrollEmployeeLine[] = []
    for (const [key, rows] of groups) {
      for (const r of largestRemainderCents(rows, canonical.get(key) ?? 0)) {
        if (r.cents === 0 && r.amount === 0) continue
        out.push({
          idDealer: r.idDealer,
          idUsuario: r.idUsuario,
          periodoDesde: r.periodoDesde,
          periodoHasta: r.periodoHasta,
          employee: r.employee,
          position: r.position,
          cents: r.cents,
        })
      }
    }
    return out.sort(
      (a, b) =>
        (a.idDealer ?? 0) - (b.idDealer ?? 0) ||
        a.periodoDesde.localeCompare(b.periodoDesde) ||
        a.employee.localeCompare(b.employee),
    )
  }

  /**
   * Window Tint Closing (tema 4, D10): de las expenses Piecework activas de los tinteros con fecha en el mes, solo la
   * parte de los servicios con «tint» (si no entrara acá, ese costo desaparecería del reporte: el Payroll ya lo
   * descuenta). Monthly Closing no la necesita: ahí la expense entera ya está en Expenses.
   */
  private pieceworkTintExpenseLines(cc: ClosingContext) {
    if (cc.scope !== 'tint' || !cc.employeeIds?.length) return Promise.resolve([])
    return this.expenses.pieceworkServiceLines(cc.expenseFilter, cc.employeeIds, TINT_SERVICE_FRAGMENT)
  }

  /**
   * «By pay period» (§2.1.2, D3): las expenses Piecework por la fecha y el dealer de sus WO, una consulta por quincena,
   * cada línea con su quincena. En Window Tint Closing, solo la parte «tint» de los tinteros (lo de
   * `pieceworkTintExpenseLines`). Con el mes no se usa.
   */
  private async pieceworkExpenseLinesByWorkDate(cc: ClosingContext): Promise<PeriodExpenseLineRow[]> {
    const tint = cc.scope === 'tint'
    if (tint && !cc.employeeIds?.length) return []
    const opts = tint ? { employeeIds: cc.employeeIds, serviceLike: TINT_SERVICE_FRAGMENT } : {}
    return (
      await this.perRange(cc, async (r) =>
        (await this.expenses.pieceworkLinesByWorkDate(r.expenseFilter, opts)).map((l) => ({
          ...l,
          periodDesde: r.range.from,
          periodHasta: r.range.to,
        })),
      )
    ).flat()
  }

  async expenseLines(cc: ClosingContext): Promise<ExpenseLine[]> {
    let rows: PeriodExpenseLineRow[]
    if (cc.payPeriods) {
      // Con quincenas: las comunes por la fecha del ticket, en la quincena del ticket; las Piecework, por sus WO (D3).
      const regular = (
        await this.perRange(cc, async (r) =>
          (await this.expenses.linesForRange({ ...r.expenseFilter, type: 'regular' })).map((l) => ({
            ...l,
            periodDesde: r.range.from,
            periodHasta: r.range.to,
          })),
        )
      ).flat()
      rows = [...regular, ...(await this.pieceworkExpenseLinesByWorkDate(cc))]
    } else {
      const [regular, piecework] = await Promise.all([this.expenses.linesForRange(cc.expenseFilter), this.pieceworkTintExpenseLines(cc)])
      rows = [...regular, ...piecework].map((l) => ({ ...l, periodDesde: null, periodHasta: null }))
    }
    // Payroll deduction: cada uno en su quincena (P2), con lo que cuenta en este reporte.
    for (const d of await this.payrollDeductions(cc)) {
      if (!d.cents) continue
      rows.push({
        id: d.id,
        ticketDate: d.ticketDate,
        dealerId: d.dealerId,
        dealer: d.dealer,
        vendor: d.vendor,
        category: d.category,
        amount: (d.cents / 100).toFixed(2),
        notes: d.notes,
        periodDesde: cc.payPeriods ? d.periodoDesde : null,
        periodHasta: cc.payPeriods ? d.periodoHasta : null,
      })
    }
    return rows
      .map((r) => ({
        date: r.ticketDate,
        dealerId: r.dealerId,
        dealer: r.dealer,
        vendor: r.vendor,
        category: r.category,
        cents: toCents(Number(r.amount)),
        notes: r.notes,
        periodDesde: r.periodDesde,
        periodHasta: r.periodHasta,
      }))
      .sort((a, b) => a.dealer.localeCompare(b.dealer) || a.date.localeCompare(b.date))
  }

  /**
   * Una llamada por rango de días (`cc.ranges`), con una copia de los dos filtros con esas fechas, **de a una**: con
   * «By pay period» pueden ser hasta 24 quincenas y el pool `srs` tiene 5 conexiones (srs.datasource.ts). Con el mes
   * hay un solo rango, el del mes: las mismas consultas de siempre.
   */
  private async perRange<T>(
    cc: ClosingContext,
    fn: (r: { range: { from: string; to: string }; filter: SrsKpiFilter; expenseFilter: ExpenseListFilter }) => Promise<T>,
  ): Promise<T[]> {
    const out: T[] = []
    for (const range of cc.ranges) {
      out.push(
        await fn({
          range,
          filter: { ...cc.filter, fechaDesde: range.from, fechaHasta: range.to },
          expenseFilter: { ...cc.expenseFilter, from: range.from, to: range.to },
        }),
      )
    }
    return out
  }
}

/** Una línea de Expenses con la quincena en que cuenta («By pay period»); null con el mes. */
type PeriodExpenseLineRow = ExpenseLineRow & { periodDesde: string | null; periodHasta: string | null }

/**
 * Importe canónico de cada `dealer|período` menos el piecework de servicios sin «tint» (Window Tint Closing, tema
 * 6), con piso en 0. Sin descuento (Monthly Closing o «Without dealer»), devuelve el mismo mapa.
 */
export function tintPayrollCents(canonical: Map<string, number>, deduction: NonTintDeduction): Map<string, number> {
  if (!deduction.byKey.size) return canonical
  const out = new Map<string, number>()
  for (const [key, cents] of canonical) out.set(key, Math.max(0, cents - (deduction.byKey.get(key) ?? 0)))
  return out
}

function toPayrollDto(p: PayrollEmployeeLine) {
  return {
    periodDesde: p.periodoDesde,
    periodHasta: p.periodoHasta,
    employee: p.employee,
    position: p.position,
    amount: fromCents(p.cents),
  }
}

/** §5.4.5 de MC: calculado entero, hasta un día antes del fin, o sin calcular (no se suma). */
export function periodStatus(p: PayrollPeriod, coveredThrough: string | undefined): ClosingPeriodDto {
  if (!coveredThrough) return { desde: p.desde, hasta: p.hasta, status: 'notCalculated', calculatedThrough: null }
  if (coveredThrough < p.hasta) {
    return { desde: p.desde, hasta: p.hasta, status: 'partial', calculatedThrough: coveredThrough }
  }
  return { desde: p.desde, hasta: p.hasta, status: 'complete', calculatedThrough: null }
}
