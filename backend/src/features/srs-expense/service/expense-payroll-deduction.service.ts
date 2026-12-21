import { ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common'

import { fieldError } from 'src/commons/errors/field.error'
import { SrsContext } from 'src/srs/auth/srs-auth-context.service'
import { ROL_ACCION_EXPENSES_PAYROLL_DEDUCTION, SrsPermissionRepository } from 'src/srs/auth/srs-permission.repository'
import { expenseScopeOf } from 'src/srs/expenses/expense-dealer-scope'
import { ExpenseReportRepository } from 'src/srs/expenses/repository/expense-report.repository'
import { PayrollSnapshotKpiRepository } from 'src/srs/payroll/repository/payroll-snapshot-kpi.repository'
import { PayrollSourceRepository } from 'src/srs/payroll/snapshot/payroll-source.repository'
import { UsuarioSrsService } from 'src/features/srs-usuario/service/usuario-srs.service'
import {
  MSG_DEDUCTION_CHANGED,
  MSG_DEDUCTION_EMPLOYEE_NOT_IN_DEALER,
  MSG_DEDUCTION_NO_PAY_PERIODS,
  PayPeriod,
  availableCents,
  fitsInAvailable,
  msgNoPay,
  msgOverEarned,
  msgPeriodApproved,
  periodContaining,
} from '../rules/expense-payroll-deduction'
import { toCents } from '../rules/expense-rules'

/** Lo que define dónde y cuánto se descuenta. */
export interface DeductionTarget {
  idEmployee: number
  idDealer: number
  ticketDate: string
  amount: string
}

export interface PayrollDeductionEmployeeDto {
  id: number
  name: string
  thumbnailUuid: string | null
  logoImg: string | null
}

/**
 * Las reglas de un Payroll deduction que leen la base (plans/plan-expense-payroll-descuento, reglas 6, 7, 9 y 10):
 * permiso y sesión interna, la quincena de la fecha, el candado, el bloqueo por horas aprobadas, el tope y los
 * empleados elegibles. Las llama el facade dentro de su transacción.
 */
@Injectable()
export class ExpensePayrollDeductionService {
  constructor(
    @Inject(ExpenseReportRepository) private readonly report: ExpenseReportRepository,
    @Inject(SrsPermissionRepository) private readonly permissions: SrsPermissionRepository,
    @Inject(PayrollSourceRepository) private readonly payrollSource: PayrollSourceRepository,
    @Inject(PayrollSnapshotKpiRepository) private readonly snapshot: PayrollSnapshotKpiRepository,
    @Inject(UsuarioSrsService) private readonly usuarios: UsuarioSrsService,
  ) {}

  /** Permiso nuevo (154) y sesión interna: cargar, cambiar el dinero, borrar o restaurar un descuento. */
  async assertCanManage(ctx: SrsContext): Promise<void> {
    await this.permissions.assertRolAccion(ctx, ROL_ACCION_EXPENSES_PAYROLL_DEDUCTION)
    await this.permissions.assertInternalSession(ctx)
  }

  /** La sesión no ve descuentos (usuario externo): ninguna lectura de expenses los trae. */
  isExternal(ctx: SrsContext): Promise<boolean> {
    return this.permissions.isExternalSession(ctx)
  }

  /** La quincena de la empresa que contiene el día; sin método de pago, error en la fecha. */
  async periodOf(idDealerProvider: number, day: string): Promise<PayPeriod> {
    const provider = await this.payrollSource.getProvider(idDealerProvider)
    if (!provider || provider.paymentMethod === null) throw fieldError('ticketDate', MSG_DEDUCTION_NO_PAY_PERIODS)
    const period = periodContaining(await this.payrollSource.getPeriods(provider, day, day), day)
    if (!period) throw fieldError('ticketDate', MSG_DEDUCTION_NO_PAY_PERIODS)
    return period
  }

  /**
   * El candado de los dealers (DEALER_REL `FOR UPDATE`): va antes de cualquier lectura común de la transacción. Un
   * dealer que no es de la empresa no tiene fila: error en el campo.
   */
  async lockDealers(idDealerProvider: number, dealerIds: number[], field = 'idDealer'): Promise<void> {
    const found = await this.report.lockDealerRels(idDealerProvider, dealerIds)
    for (const id of dealerIds) {
      if (!found.has(Number(id))) throw fieldError(field, 'Choose a dealer.')
    }
  }

  /**
   * La fila con candado, leída de nuevo después de tomar el candado de los dealers: si cambió de dealer, fecha,
   * empleado o monto mientras se esperaba, se rechaza (regla 7 del plan, el caso A→B / A→C).
   */
  async assertHeadUnchanged(
    id: number,
    idDealerProvider: number,
    before: { idDealer: number; ticketDate: string; idEmployeeDeduction: number | null; amount: string },
  ): Promise<void> {
    const now = await this.report.lockExpenseHead(id, idDealerProvider)
    if (
      !now ||
      now.idDealer !== before.idDealer ||
      now.ticketDate !== before.ticketDate ||
      now.idEmployeeDeduction !== before.idEmployeeDeduction ||
      now.amount !== before.amount
    ) {
      throw new ConflictException(MSG_DEDUCTION_CHANGED)
    }
  }

  /** Regla 9 (P1): con las horas de ese dealer aprobadas en esa quincena, el descuento no se carga ni se cambia. */
  async assertPeriodOpen(ctx: SrsContext, idDealer: number, period: PayPeriod, field = 'ticketDate'): Promise<void> {
    if (!(await this.report.isPayrollPeriodApproved(ctx.idDealerProvider, idDealer, period.desde))) return
    const names = await this.report.dealerNames(ctx.idDealerProvider, [idDealer])
    throw fieldError(field, msgPeriodApproved(names.get(idDealer) ?? String(idDealer), period))
  }

  /**
   * Regla 6: el empleado es de la empresa y está asignado al dealer, o cobró en él en esa quincena (aunque no tenga el
   * rol en ese dealer).
   */
  async assertEligible(ctx: SrsContext, idEmployee: number, idDealer: number, period: PayPeriod): Promise<void> {
    if (await this.report.employeeAssigned(ctx.idDealerProvider, idEmployee, [idDealer])) return
    const paid = await this.snapshot.employeesPaidInPeriod(ctx.idDealerProvider, idDealer, period.desde)
    if (paid.includes(idEmployee)) return
    throw fieldError('payrollEmployeeId', MSG_DEDUCTION_EMPLOYEE_NOT_IN_DEALER)
  }

  /**
   * Regla 7, al guardar: la suma de los descuentos del empleado en ese dealer y esa quincena no pasa lo que cobra
   * (`GET_PAYROLL_EARNED`, hasta el día que cubre el snapshot). En centavos, la misma cifra que dice el mensaje.
   */
  async assertWithinEarned(ctx: SrsContext, target: DeductionTarget, period: PayPeriod, excludeId: number | null): Promise<void> {
    const coverage = (await this.snapshot.periodCoverage(ctx.idDealerProvider, [period.desde])).get(period.desde) ?? null
    const [earned, others] = await Promise.all([
      this.report.payrollEarned(ctx.idDealerProvider, target.idDealer, target.idEmployee, period.desde, coverage),
      this.report.payrollDeductionSum(ctx.idDealerProvider, target.idDealer, target.idEmployee, period.desde, period.hasta, excludeId),
    ])
    const available = availableCents(earned, others)
    if (fitsInAvailable(target.amount, available)) return
    const [dealers, users] = await Promise.all([
      this.report.dealerNames(ctx.idDealerProvider, [target.idDealer]),
      this.report.userNames(ctx.idDealerProvider, [target.idEmployee]),
    ])
    const dealer = dealers.get(target.idDealer) ?? String(target.idDealer)
    const employee = users.get(target.idEmployee) ?? String(target.idEmployee)
    if (!coverage || toCents(earned) <= 0) throw fieldError('totalAmount', msgNoPay(employee, dealer, period))
    // El texto aprobado (§1.5) dice lo que cobra; el tope descuenta además los otros descuentos de la quincena.
    throw fieldError('totalAmount', msgOverEarned(employee, dealer, period, toCents(earned), coverage))
  }

  /** Todo lo de una fecha, un dealer y un empleado nuevos: quincena abierta, empleado elegible y tope. */
  async validateTarget(ctx: SrsContext, target: DeductionTarget, excludeId: number | null): Promise<PayPeriod> {
    const period = await this.periodOf(ctx.idDealerProvider, target.ticketDate)
    await this.assertPeriodOpen(ctx, target.idDealer, period)
    await this.assertEligible(ctx, target.idEmployee, target.idDealer, period)
    await this.assertWithinEarned(ctx, target, period, excludeId)
    return period
  }

  /**
   * Combo «Employee» de Add Expense (regla 6): los asignados al dealer más los que cobran en él en la quincena de la
   * fecha, con la foto. Dice quién cobró dónde: pide el permiso nuevo y sesión interna.
   */
  async employees(ctx: SrsContext, idDealer: number, ticketDate: string): Promise<PayrollDeductionEmployeeDto[]> {
    await this.assertCanManage(ctx)
    const allowed = await this.report.dealerIdsInRestriction(expenseScopeOf(ctx), [idDealer])
    if (!allowed.includes(idDealer)) throw new ForbiddenException('Forbidden')
    const period = await this.periodOf(ctx.idDealerProvider, ticketDate)
    const [assigned, paid] = await Promise.all([
      this.report.employees(ctx.idDealerProvider, '', [idDealer]),
      this.snapshot.employeesPaidInPeriod(ctx.idDealerProvider, idDealer, period.desde),
    ])
    const cards = await this.usuarios.employeeCardsByIds(ctx.idDealerProvider, [...assigned.map((a) => a.id), ...paid])
    return cards.sort((a, b) => a.name.localeCompare(b.name))
  }
}
