import { Injectable } from '@nestjs/common'

import { JobRun } from '../features/job-run/entity/job-run.jobsentity'
import { JobRunService, utcNow } from '../features/job-run/service/job-run.service'
import { isScheduleBillingEnabled } from '../srs/billing/schedule/schedule-billing-env'
import { jobsCronDisabledReason } from './jobs-env'

/** El nombre del job `schedule-billing` (sin importar el job, para no traer su módulo al watchdog). */
const SCHEDULE_BILLING_JOB_NAME = 'schedule-billing'
import { JobAlertService } from './job-alert.service'
import { emptyJobResult, JobContext, JobHandler, JobResult } from './job.interface'

/** La corrida diaria tiene que haber terminado `ok` en las últimas 26 h. */
export const DAILY_RUN_MAX_AGE_MS = 26 * 3_600_000

/**
 * La ventana de cada job según su frecuencia (regla `worker-jobs`): `payment-status-refresh` corre cada minuto, así que
 * 15 minutos sin una corrida ok ya es atraso (plans/plan-reconciliations-v0 §14, review de código R13). Los demás, 26 h.
 */
export const JOB_RUN_MAX_AGE_MS: Record<string, number> = {
  'payment-status-refresh': 15 * 60_000,
}

export function jobRunMaxAgeMs(jobName: string): number {
  return JOB_RUN_MAX_AGE_MS[jobName] ?? DAILY_RUN_MAX_AGE_MS
}

function ageLabel(ms: number): string {
  return ms % 3_600_000 === 0 ? `${ms / 3_600_000} h` : `${Math.round(ms / 60_000)} min`
}

/**
 * Jobs que el watchdog y `/api/health/jobs` vigilan: su última corrida por cron terminó ok y dentro de su ventana
 * (`jobRunMaxAgeMs`: 26 h los diarios, 15 min `payment-status-refresh`, que corre cada minuto).
 */
export const CRITICAL_DAILY_JOBS = ['payroll-snapshot', 'car-vin-recheck', 'payment-status-refresh'] as const

/**
 * Los jobs que vigilan el watchdog, `/api/health/jobs` y la franja del monitor: los fijos, más `schedule-billing` solo
 * si su interruptor está prendido (plans/plan-schedule-billing-v0, D8: apagado no cuenta).
 */
export function criticalDailyJobs(): string[] {
  return [...CRITICAL_DAILY_JOBS, ...(isScheduleBillingEnabled() ? [SCHEDULE_BILLING_JOB_NAME] : [])]
}

/** Motivo por el que la corrida diaria de un job no está al día, o null si está bien. */
export async function dailyRunProblem(runs: JobRunService, jobName: string): Promise<string | null> {
  const last = await runs.lastOf(jobName, 'cron')
  if (!last) return 'never ran by cron'
  if (last.status === 'failed') return `last daily run failed (run ${last.id}, ${last.startedAt} UTC)`
  const lastOk = last.status === 'ok' ? last : await runs.lastOf(jobName, 'cron', 'ok')
  if (!lastOk) return 'no successful daily run'
  const maxAge = jobRunMaxAgeMs(jobName)
  const since = utcNow(new Date(Date.now() - maxAge))
  if (String(lastOk.finishedAt ?? lastOk.startedAt) < since) {
    return `last successful run is older than ${ageLabel(maxAge)} (run ${lastOk.id}, ${lastOk.startedAt} UTC)`
  }
  return null
}

export interface DailyRunStatus {
  /** ok / failed / missing (sin corrida ok en 26 h) / disabled (sin cron: dev o apagado). */
  state: 'ok' | 'failed' | 'missing' | 'disabled'
  reason: string | null
  lastRun: JobRun | null
}

/** Estado de la corrida diaria para la franja del monitor: la misma regla que `/api/health/jobs`. */
export async function dailyRunStatus(runs: JobRunService, jobName: string): Promise<DailyRunStatus> {
  const lastRun = await runs.lastOf(jobName, 'cron')
  const disabled = jobsCronDisabledReason()
  if (disabled) return { state: 'disabled', reason: disabled, lastRun }
  const problem = await dailyRunProblem(runs, jobName)
  if (!problem) return { state: 'ok', reason: null, lastRun }
  return { state: lastRun?.status === 'failed' ? 'failed' : 'missing', reason: problem, lastRun }
}

/**
 * Watchdog diario (09:00 NY): si la corrida diaria de un job crítico no terminó ok en las últimas
 * 26 h, manda la alerta. Queda su propia fila `JOB_RUN(job_name='watchdog')`.
 */
@Injectable()
export class WatchdogJob implements JobHandler<Record<string, unknown>> {
  readonly name = 'watchdog'

  constructor(
    private readonly runs: JobRunService,
    private readonly alerts: JobAlertService,
  ) {}

  async run(_payload: Record<string, unknown>, ctx: JobContext): Promise<JobResult> {
    const result = emptyJobResult()
    const problems: Record<string, string> = {}
    for (const jobName of criticalDailyJobs()) {
      result.itemsTotal++
      const problem = await dailyRunProblem(this.runs, jobName)
      if (!problem) continue
      problems[jobName] = problem
      result.itemsChanged++
      await ctx.log('warn', `${jobName}: ${problem}`)
      const run = await this.runs.findById(ctx.runId)
      if (run) await this.alerts.onWatchdog(run, jobName, problem)
    }
    result.summary = { problems }
    return result
  }
}
