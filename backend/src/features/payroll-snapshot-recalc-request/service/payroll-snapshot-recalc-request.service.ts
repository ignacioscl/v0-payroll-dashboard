import { Inject, Injectable } from '@nestjs/common'

import { GlobalBaseService } from '../../../commons/service/global.base.service'
import { PayrollSnapshotRecalcRequestQueryDto } from '../dto/payroll-snapshot-recalc-request.dto'
import { PayrollSnapshotRecalcRequest } from '../entity/payroll-snapshot-recalc-request.entity'
import { PayrollSnapshotRecalcRequestRepository } from '../repository/payroll-snapshot-recalc-request.repository'

/**
 * Pedidos de recálculo del snapshot de Payroll (migration 041, plans/plan-piecework-desde-fecha T6). Los inserta legacy;
 * el job `payroll-snapshot` los lee y los marca hechos.
 */
@Injectable()
export class PayrollSnapshotRecalcRequestService extends GlobalBaseService<
  PayrollSnapshotRecalcRequest,
  PayrollSnapshotRecalcRequestQueryDto
> {
  constructor(
    @Inject(PayrollSnapshotRecalcRequestRepository) private readonly repository: PayrollSnapshotRecalcRequestRepository,
  ) {
    super()
  }

  protected getRepository(): PayrollSnapshotRecalcRequestRepository {
    return this.repository
  }

  /** Los pendientes; `idContratista` null = de todas las empresas. */
  pending(idContratista: number | null): Promise<PayrollSnapshotRecalcRequest[]> {
    return this.repository.pending(idContratista)
  }

  /** `done_at` (UTC, `YYYY-MM-DD HH:MM:SS`) e `id_job_run` a los pedidos que siguen pendientes. */
  markDone(ids: number[], doneAt: string, idJobRun: number): Promise<number> {
    return this.repository.markDone(ids, doneAt, idJobRun)
  }
}
