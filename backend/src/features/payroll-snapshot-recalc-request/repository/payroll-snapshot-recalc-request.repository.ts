import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, Repository } from 'typeorm'

import { BaseRepository } from '../../../commons/repository/base.repository'
import { PaginationDto } from '../../../commons/pagination/Pagination.dto'
import { PayrollSnapshotRecalcRequestQueryDto } from '../dto/payroll-snapshot-recalc-request.dto'
import { PayrollSnapshotRecalcRequest } from '../entity/payroll-snapshot-recalc-request.entity'

@Injectable()
export class PayrollSnapshotRecalcRequestRepository extends BaseRepository<
  PayrollSnapshotRecalcRequest,
  PayrollSnapshotRecalcRequestQueryDto
> {
  constructor(
    @InjectRepository(PayrollSnapshotRecalcRequest)
    private readonly _: Repository<PayrollSnapshotRecalcRequest>,
  ) {
    super(_.target, _.manager, _.queryRunner)
  }

  public async fetch(payload: PayrollSnapshotRecalcRequestQueryDto): Promise<PaginationDto<PayrollSnapshotRecalcRequest>> {
    const query = this.createQueryBuilder('r')
    if (payload.id != null) query.andWhere('r.id = :id', { id: payload.id })
    if (payload.idContratista != null) query.andWhere('r.idContratista = :c', { c: payload.idContratista })
    query.orderBy('r.id', 'ASC')
    return this.applyPagination(query, {})
  }

  /** Los pendientes (`done_at` NULL), de una empresa o de todas, por id. Usa `idx_psrr_done` / `idx_psrr_contratista_done`. */
  async pending(idContratista: number | null): Promise<PayrollSnapshotRecalcRequest[]> {
    return this.find({
      where: idContratista === null ? { doneAt: IsNull() } : { idContratista, doneAt: IsNull() },
      order: { id: 'ASC' },
    })
  }

  /** Marca hechos los pedidos que siguen pendientes (si otra corrida ya los marcó, no los pisa). */
  async markDone(ids: number[], doneAt: string, idJobRun: number): Promise<number> {
    if (!ids.length) return 0
    const res = await this.update({ id: In(ids), doneAt: IsNull() }, { doneAt, idJobRun })
    return res.affected ?? 0
  }
}
