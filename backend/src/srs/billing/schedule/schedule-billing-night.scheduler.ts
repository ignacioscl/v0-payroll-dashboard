import { Injectable, Logger } from '@nestjs/common'

import { JobRunService } from '../../../features/job-run/service/job-run.service'
import { ScheduleBillingNightService } from '../../../features/schedule-billing-night/service/schedule-billing-night.service'
import { JobAlertService } from '../../../jobs/job-alert.service'
import { JobRunnerService } from '../../../jobs/job-runner.service'
import { isNightOverdue, todayNy } from './schedule-billing-dates'
import { SCHEDULE_BILLING_JOB } from './schedule-billing.job'

/** El `error` que deja el runner en una corrida cortada por un reinicio (`JobRunService.markInterrupted`). */
export const INTERRUPTED_BY_RESTART = 'interrumpida por reinicio'

/**
 * La noche de `schedule-billing` en la base (plans/plan-schedule-billing-v0, D18). El tick de las 23:55 graba la noche
 * `pending` y pide la corrida nocturna; cada 5 minutos y al arrancar se retoman las `pending` (una corrida salteada por
 * `lock busy` o un reinicio no pierde la noche). A las 06:00 del día siguiente, una noche que nunca entró pasa a
 * `missed` con alerta. Solo la corrida nocturna (`night: true`) la pasa a `running` y a `done` (en el job).
 *
 * Vive en `JobsModule` (usa el runner) y lo llama `JobsCron`.
 */
@Injectable()
export class ScheduleBillingNightScheduler {
  private readonly logger = new Logger('ScheduleBilling')

  constructor(
    private readonly runner: JobRunnerService,
    private readonly nights: ScheduleBillingNightService,
    private readonly runs: JobRunService,
    private readonly alerts: JobAlertService,
  ) {}

  /** 23:55 de Nueva York: la noche de hoy, `pending`, y la corrida. */
  async tick(now: Date = new Date()): Promise<void> {
    const date = todayNy(now)
    await this.nights.ensurePending(date)
    await this.runner.run(SCHEDULE_BILLING_JOB, { date, night: true }, 'cron')
  }

  /** Cada 5 minutos y al arrancar: las noches que quedaron sin correr. */
  async resume(now: Date = new Date()): Promise<void> {
    // Una noche `running` que ya no la corre nadie vuelve a `pending` (la corrida nocturna es idempotente por regla, D5):
    //  - su corrida terminó (cortada por reinicio, o fallida por un error fuera de las reglas) sin cerrar la noche;
    //  - su corrida sigue `running` pero el candado del job está libre: el proceso murió en otro host (al recrear el
    //    contenedor cambia el hostname y el arranque del runner solo mira las corridas del host nuevo). Esa corrida
    //    pasa a `failed` como las que corta un reinicio.
    // Si el candado está tomado, la corrida sigue viva y no se toca.
    for (const night of await this.nights.listByStatus(['running'])) {
      const run = night.idJobRun ? await this.runs.findById(night.idJobRun) : null
      if (run && run.status === 'running') {
        if (!(await this.runner.isJobLockFree(SCHEDULE_BILLING_JOB))) continue
        await this.runs.markInterrupted([run.id!])
        this.logger.warn(`schedule-billing: corrida ${run.id} quedó 'running' sin candado; pasa a 'failed'`)
      }
      await this.nights.setStatus(night, 'pending')
      this.logger.warn(
        `schedule-billing: noche ${night.runDate} vuelve a pending (corrida ${run?.id ?? '-'}: ${run?.status === 'running' ? INTERRUPTED_BY_RESTART : (run?.status ?? 'no existe')})`,
      )
    }
    for (const night of await this.nights.listByStatus(['pending'])) {
      if (isNightOverdue(night.runDate, now)) {
        await this.nights.setStatus(night, 'missed', { finished: true })
        await this.alerts.onNightMissed(SCHEDULE_BILLING_JOB, night.runDate)
        continue
      }
      const outcome = await this.runner.run(SCHEDULE_BILLING_JOB, { date: night.runDate, night: true }, 'cron')
      // Con el candado ocupado la noche sigue `pending`; la próxima pasada la vuelve a pedir.
      if (outcome.status === 'skipped') break
    }
  }
}
