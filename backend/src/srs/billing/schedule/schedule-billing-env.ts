import { isJobsProd } from '../../../jobs/jobs-env'
import { isYmd } from './schedule-billing-dates'

/**
 * Variables del job `schedule-billing` (plans/plan-schedule-billing-v0, D8, D10, D13, D16, §13), leídas en un solo
 * lugar. Ningún otro archivo del job mira `process.env`.
 */

/** D8: el interruptor del job. Apagado, el cron no lo registra y el runner lo frena antes del candado. */
export function isScheduleBillingEnabled(): boolean {
  return process.env.SCHEDULE_BILLING_ENABLED === 'true'
}

/**
 * D10: el job pide el mail al PHP solo con `SCHEDULE_BILLING_DELIVERY_ENABLED=true` (va **solo** en el `.env` de PROD)
 * y `isJobsProd()`. `JOBS_DEV_FORCE` no cuenta. Si no, el mail queda `suppressed`.
 */
export function isScheduleBillingDeliveryEnabled(): boolean {
  return process.env.SCHEDULE_BILLING_DELIVERY_ENABLED === 'true' && isJobsProd()
}

/** D13: la fecha de salida del job. Una corrida a mano no puede ser anterior (antes facturaba legacy). `null` = falta. */
export function scheduleBillingSince(): string | null {
  const raw = process.env.SCHEDULE_BILLING_SINCE?.trim() ?? ''
  return isYmd(raw) ? raw : null
}

/** D9: la clave de máquina del endpoint PHP (la misma que `schedule_billing_token` del config.ini). */
export function scheduleBillingJobToken(): string {
  return process.env.SCHEDULE_BILLING_JOB_TOKEN?.trim() ?? ''
}

/** D16: a quién va el resumen de la noche. */
export function scheduleBillingSummaryTo(): string {
  return process.env.SCHEDULE_BILLING_SUMMARY_TO?.trim() ?? ''
}

/** Base del PHP (la misma que usan el export de invoices y vin-recheck). */
export function scheduleBillingPhpBaseUrl(): string {
  return process.env.SRS_API_URL?.trim() ?? ''
}

/** Expresiones de cron para probar en local (`JOBS_DEV_FORCE`); en PROD, las fijas. */
export function scheduleBillingCronExpr(fallback: string): string {
  return process.env.JOBS_SCHEDULE_BILLING_CRON_EXPR?.trim() || fallback
}

export function scheduleBillingResumeCronExpr(fallback: string): string {
  return process.env.JOBS_SCHEDULE_BILLING_RESUME_CRON_EXPR?.trim() || fallback
}
