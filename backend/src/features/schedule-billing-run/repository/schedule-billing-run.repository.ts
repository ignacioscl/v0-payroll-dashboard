import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'

import { BaseRepository } from '../../../commons/repository/base.repository'
import { PaginationDto } from '../../../commons/pagination/Pagination.dto'
import { JOBS_CONNECTION } from '../../../jobs/jobs.datasource'
import { ScheduleBillingRunQueryDto } from '../dto/schedule-billing-run.dto'
import { ScheduleBillingRun } from '../entity/schedule-billing-run.jobsentity'

@Injectable()
export class ScheduleBillingRunRepository extends BaseRepository<ScheduleBillingRun, ScheduleBillingRunQueryDto> {
  constructor(
    @InjectRepository(ScheduleBillingRun, JOBS_CONNECTION)
    private readonly _: Repository<ScheduleBillingRun>,
  ) {
    super(_.target, _.manager, _.queryRunner)
  }

  public async fetch(payload: ScheduleBillingRunQueryDto): Promise<PaginationDto<ScheduleBillingRun>> {
    const query = this.createQueryBuilder('r')
    if (payload.id != null) query.andWhere('r.id = :id', { id: payload.id })
    if (payload.idSchedule != null) query.andWhere('r.idSchedule = :s', { s: payload.idSchedule })
    if (payload.runDate) query.andWhere('r.runDate = :d', { d: payload.runDate })
    query.orderBy('r.id', 'DESC')
    return this.applyPagination(query, {})
  }
}
