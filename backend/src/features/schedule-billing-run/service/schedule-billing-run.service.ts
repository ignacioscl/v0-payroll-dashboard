import { Inject, Injectable } from '@nestjs/common'

import { GlobalBaseService } from '../../../commons/service/global.base.service'
import { ScheduleBillingRunQueryDto } from '../dto/schedule-billing-run.dto'
import { ScheduleBillingRun } from '../entity/schedule-billing-run.jobsentity'
import { ScheduleBillingRunRepository } from '../repository/schedule-billing-run.repository'

export type ScheduleBillingRunInput = Omit<ScheduleBillingRun, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>

/** `srssui5_srs_jobs.SCHEDULE_BILLING_RUN`: una fila por regla y día (plans/plan-schedule-billing-v0, D5 y D6). */
@Injectable()
export class ScheduleBillingRunService extends GlobalBaseService<ScheduleBillingRun, ScheduleBillingRunQueryDto> {
  constructor(@Inject(ScheduleBillingRunRepository) private readonly repository: ScheduleBillingRunRepository) {
    super()
  }

  protected getRepository(): ScheduleBillingRunRepository {
    return this.repository
  }

  async get(idSchedule: number, runDate: string): Promise<ScheduleBillingRun | null> {
    return this.repository.findOne({ where: { idSchedule, runDate } })
  }

  /** Las filas de un día (para el resumen y las pruebas). */
  async listByDate(runDate: string): Promise<ScheduleBillingRun[]> {
    return this.repository.find({ where: { runDate }, order: { id: 'ASC' } })
  }

  /**
   * Guarda la fila. Clave natural (id_schedule, run_date): si existe se actualiza esa fila, si no se inserta (sin
   * upsert: regla sql-no-insert-upsert; molde `PayrollPeriodStateService.save`).
   */
  async save(row: ScheduleBillingRunInput): Promise<ScheduleBillingRun> {
    const current = await this.get(row.idSchedule, row.runDate)
    if (current) {
      Object.assign(current, row)
      return this.repository.save(current)
    }
    return this.repository.save(this.repository.create(row))
  }
}
