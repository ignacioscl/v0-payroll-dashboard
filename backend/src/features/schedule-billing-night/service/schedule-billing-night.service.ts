import { Inject, Injectable } from '@nestjs/common'
import { In } from 'typeorm'

import { GlobalBaseService } from '../../../commons/service/global.base.service'
import { utcNow } from '../../job-run/service/job-run.service'
import { ScheduleBillingNightQueryDto } from '../dto/schedule-billing-night.dto'
import { ScheduleBillingNight, ScheduleBillingNightStatus } from '../entity/schedule-billing-night.jobsentity'
import { ScheduleBillingNightRepository } from '../repository/schedule-billing-night.repository'

/** `srssui5_srs_jobs.SCHEDULE_BILLING_NIGHT` (plans/plan-schedule-billing-v0, D18). */
@Injectable()
export class ScheduleBillingNightService extends GlobalBaseService<ScheduleBillingNight, ScheduleBillingNightQueryDto> {
  constructor(@Inject(ScheduleBillingNightRepository) private readonly repository: ScheduleBillingNightRepository) {
    super()
  }

  protected getRepository(): ScheduleBillingNightRepository {
    return this.repository
  }

  async get(runDate: string): Promise<ScheduleBillingNight | null> {
    return this.repository.findOne({ where: { runDate } })
  }

  /** El tick de las 23:55: graba la noche `pending` si no existe. Si ya existe, la deja como está. */
  async ensurePending(runDate: string): Promise<ScheduleBillingNight> {
    const current = await this.get(runDate)
    if (current) return current
    return this.repository.save(
      this.repository.create({ runDate, status: 'pending', requestedAt: utcNow(), finishedAt: null, idJobRun: null }),
    )
  }

  /** Noches en esos estados, de la más vieja a la más nueva. */
  async listByStatus(statuses: ScheduleBillingNightStatus[]): Promise<ScheduleBillingNight[]> {
    return this.repository.find({ where: { status: In(statuses) }, order: { runDate: 'ASC' } })
  }

  async setStatus(
    night: ScheduleBillingNight,
    status: ScheduleBillingNightStatus,
    patch: { idJobRun?: number | null; finished?: boolean } = {},
  ): Promise<ScheduleBillingNight> {
    night.status = status
    if (patch.idJobRun !== undefined) night.idJobRun = patch.idJobRun
    if (patch.finished) night.finishedAt = utcNow()
    return this.repository.save(night)
  }
}
