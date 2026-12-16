import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common'
import { SchedulerRegistry } from '@nestjs/schedule'
import { CronJob } from 'cron'

import { PAYROLL_TIME_ZONE } from '../srs/payroll/snapshot/payroll-dates'
import {
  isScheduleBillingEnabled,
  scheduleBillingCronExpr,
  scheduleBillingResumeCronExpr,
} from '../srs/billing/schedule/schedule-billing-env'
import { ScheduleBillingNightScheduler } from '../srs/billing/schedule/schedule-billing-night.scheduler'
import { JobRunnerService } from './job-runner.service'
import { isJobsCronEnabled, jobsCronDisabledReason } from './jobs-env'

/** 00:30 NY: snapshot de payroll hasta el corte (hoy − 1 desde el 16/12/2026; antes hoy − 2). Sin pasada horaria (decisión 30/09). */
const DAILY_CRON = '30 0 * * *'
/** 09:00 NY: alerta si la corrida diaria no terminó ok en las últimas 26 h. */
const WATCHDOG_CRON = '0 9 * * *'
/** 01:00 NY: reconsulta de los VIN resueltos por patrón, después del snapshot (plans/plan-vin-recheck). */
const VIN_RECHECK_CRON = '0 1 * * *'
/** Cada minuto: el estado de pago de las invoices que cambiaron (plans/plan-reconciliations-v0 §7.4). */
const PAY_STATUS_CRON = '* * * * *'
/** 23:55 NY: Schedule Billing, la hora del cron PHP que reemplaza (plans/plan-schedule-billing-v0, §8.4, D0b). */
const SCHEDULE_BILLING_CRON = '55 23 * * *'
/** Cada 5 minutos: las noches de Schedule Billing que quedaron `pending` (D18). */
const SCHEDULE_BILLING_RESUME_CRON = '*/5 * * * *'

/**
 * Crons de los jobs, registrados al arrancar solo si corresponde (ver `jobs-env.ts`): en dev
 * nunca, en producción con JOBS_CRON_ENABLED=true. `JOBS_CRON_EXPR` / `JOBS_WATCHDOG_CRON_EXPR` /
 * `JOBS_VIN_RECHECK_CRON_EXPR` / `JOBS_PAY_STATUS_CRON_EXPR` acortan las expresiones para probar en local con JOBS_DEV_FORCE.
 */
@Injectable()
export class JobsCron implements OnApplicationBootstrap {
  private readonly logger = new Logger('Jobs')

  constructor(
    private readonly runner: JobRunnerService,
    private readonly scheduler: SchedulerRegistry,
    private readonly scheduleBillingNights: ScheduleBillingNightScheduler,
  ) {}

  onApplicationBootstrap(): void {
    if (!isJobsCronEnabled()) {
      this.logger.log(`jobs: cron ${jobsCronDisabledReason()}`)
      return
    }
    this.add('payroll-snapshot-daily', process.env.JOBS_CRON_EXPR?.trim() || DAILY_CRON, () =>
      this.runner.run('payroll-snapshot', {}, 'cron'),
    )
    this.add('jobs-watchdog', process.env.JOBS_WATCHDOG_CRON_EXPR?.trim() || WATCHDOG_CRON, () =>
      this.runner.run('watchdog', {}, 'watchdog'),
    )
    this.add('car-vin-recheck-daily', process.env.JOBS_VIN_RECHECK_CRON_EXPR?.trim() || VIN_RECHECK_CRON, () =>
      this.runner.run('car-vin-recheck', {}, 'cron'),
    )
    this.add('payment-status-refresh', process.env.JOBS_PAY_STATUS_CRON_EXPR?.trim() || PAY_STATUS_CRON, () =>
      this.runner.run('payment-status-refresh', {}, 'cron'),
    )
    // D8: con el interruptor apagado el cron no lo registra.
    if (isScheduleBillingEnabled()) {
      this.add('schedule-billing-night', scheduleBillingCronExpr(SCHEDULE_BILLING_CRON), () => this.scheduleBillingNights.tick())
      this.add('schedule-billing-resume', scheduleBillingResumeCronExpr(SCHEDULE_BILLING_RESUME_CRON), () =>
        this.scheduleBillingNights.resume(),
      )
      // D18: al arrancar, las noches que quedaron sin correr (la corrida cortada por un reinicio ya pasó a `failed`
      // en `JobRunnerService.onModuleInit`).
      this.scheduleBillingNights
        .resume()
        .catch((e) => this.logger.error(`jobs: schedule-billing al arrancar falló: ${(e as Error)?.message ?? e}`))
    } else {
      this.logger.log('jobs: schedule-billing apagado (SCHEDULE_BILLING_ENABLED)')
    }
  }

  private add(name: string, expr: string, tick: () => Promise<unknown>): void {
    const job = CronJob.from({
      cronTime: expr,
      timeZone: PAYROLL_TIME_ZONE,
      start: false,
      onTick: () => {
        tick().catch((e) => this.logger.error(`jobs: ${name} falló: ${(e as Error)?.message ?? e}`))
      },
    })
    this.scheduler.addCronJob(name, job as any)
    job.start()
    this.logger.log(`jobs: cron ${name} «${expr}» (${PAYROLL_TIME_ZONE})`)
  }
}
