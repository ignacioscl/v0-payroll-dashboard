import {
  INVOICE_TYPE_BY_SERVICES,
  INVOICE_TYPE_MULTI_SERVICES,
  INVOICE_TYPE_SELECTED_SERVICES,
  WORKFLOW_COMPLETED,
  WoInvoiceType,
} from '../dto/wo-to-be-billed.dto'
import { cutoffDateTime, scheduleRange, weekdaySundayZero } from './schedule-billing-dates'

/**
 * De una regla de Schedule Billing al filtro del núcleo de WO to be Billed (plans/plan-schedule-billing-v0, §8.3, D2).
 * Función pura: no lee la base. Paridad con `public/php/cron/cron.billing.php:52-106` y
 * `InvoiceStatementHelperService::generateInv` (`:56-115`), salvo lo declarado en §2.1 del plan.
 */

export const SCHEDULE_INTERVAL_DAY = 1
export const SCHEDULE_INTERVAL_WEEK = 2

/** Lo que la función necesita de la regla (`INVOICE_STATEMENT_SCHEDULE`). */
export type ScheduleRuleInput = {
  id: number
  estado: number
  scheduleInterval: number
  excecutionDay: number | null
  statementType: number
  idDepartment: number | null
  idInvoiceService: number | null
  hasIncludeZero: number
  idsStatusIncluded: string | null
  /** `UNIX_TIMESTAMP(create_date)`: el instante en que se creó (D19). */
  createdEpoch: number
}

/** El filtro para el núcleo (el resto de `WoToBeBilledFilter` lo completa el job con la empresa y el dealer). */
export type ScheduleBatch = {
  dateFrom: string
  dateTo: string
  invoiceType: WoInvoiceType
  departments: number[]
  services: number[]
  status: number[]
  includeZero: boolean
  fechaAltaBefore: string
}

export type ScheduleDecision =
  | { kind: 'run'; batch: ScheduleBatch }
  /** No le toca ese día (semanal en otro día, intervalo 3 o desconocido). */
  | { kind: 'not-today' }
  /** Dada de baja, o creada después de las 23:55 de esa noche (D19). */
  | { kind: 'not-valid-that-night' }

/**
 * Status de la regla (D20): vacío = todos; si el **primer** valor es 7 (Completed), «solo Completed» por fecha de cambio
 * a Completed, como el cron en PHP 7.4 (`"7,16" == 7` es verdadero); si no, la lista tal cual.
 */
export function parseScheduleStatus(raw: string | null): number[] {
  const ids = String(raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0)
  if (!ids.length) return []
  if (ids[0] === WORKFLOW_COMPLETED) return [WORKFLOW_COMPLETED]
  return [...new Set(ids)]
}

/** ¿Le toca correr ese día? Diaria siempre; semanal si `excecution_day` es el día de la semana (0 = domingo). */
export function runsOn(rule: Pick<ScheduleRuleInput, 'scheduleInterval' | 'excecutionDay'>, runDate: string): boolean {
  if (rule.scheduleInterval === SCHEDULE_INTERVAL_DAY) return true
  if (rule.scheduleInterval === SCHEDULE_INTERVAL_WEEK) return rule.excecutionDay === weekdaySundayZero(runDate)
  return false
}

/**
 * @param selectedServices los servicios de `INVOICE_STATEMENT_SCH_SEL_SER_REL` (solo tipo 4), en el orden de la tabla.
 * @param cutoffEpoch el instante de las 23:55 de Nueva York de esa noche (D19).
 */
export function scheduleToBatches(
  rule: ScheduleRuleInput,
  runDate: string,
  selectedServices: number[],
  cutoffEpoch: number,
): ScheduleDecision {
  if (rule.estado !== 1 || rule.createdEpoch >= cutoffEpoch) return { kind: 'not-valid-that-night' }
  if (!runsOn(rule, runDate)) return { kind: 'not-today' }

  const { dateFrom, dateTo } = scheduleRange(rule.scheduleInterval, runDate)
  const department = rule.idDepartment != null && rule.idDepartment > 0 ? [rule.idDepartment] : []
  const fixedService = rule.idInvoiceService != null && rule.idInvoiceService > 0 ? rule.idInvoiceService : null

  let invoiceType: WoInvoiceType
  let services: number[]
  if (rule.statementType === INVOICE_TYPE_SELECTED_SERVICES) {
    // Una invoice con los servicios elegidos (legacy pasa también el department de la regla, si tiene).
    invoiceType = INVOICE_TYPE_SELECTED_SERVICES
    services = [...new Set(selectedServices)]
  } else if (rule.statementType === INVOICE_TYPE_MULTI_SERVICES) {
    invoiceType = INVOICE_TYPE_MULTI_SERVICES
    services = fixedService != null ? [fixedService] : []
  } else {
    // «by Services» con servicio fijo: una invoice; sin servicio: una por servicio pendiente (P4, sin el tope de 100
    // ni el catálogo de activos de legacy).
    invoiceType = INVOICE_TYPE_BY_SERVICES
    services = fixedService != null ? [fixedService] : []
  }

  return {
    kind: 'run',
    batch: {
      dateFrom,
      dateTo,
      invoiceType,
      departments: department,
      services,
      status: parseScheduleStatus(rule.idsStatusIncluded),
      includeZero: rule.hasIncludeZero === 1,
      fechaAltaBefore: cutoffDateTime(runDate),
    },
  }
}
