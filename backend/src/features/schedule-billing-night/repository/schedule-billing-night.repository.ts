import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'

import { BaseRepository } from '../../../commons/repository/base.repository'
import { PaginationDto } from '../../../commons/pagination/Pagination.dto'
import { JOBS_CONNECTION } from '../../../jobs/jobs.datasource'
import { ScheduleBillingNightQueryDto } from '../dto/schedule-billing-night.dto'
import { ScheduleBillingNight } from '../entity/schedule-billing-night.jobsentity'

@Injectable()
export class ScheduleBillingNightRepository extends BaseRepository<ScheduleBillingNight, ScheduleBillingNightQueryDto> {
  constructor(
    @InjectRepository(ScheduleBillingNight, JOBS_CONNECTION)
    private readonly _: Repository<ScheduleBillingNight>,
  ) {
    super(_.target, _.manager, _.queryRunner)
  }

  public async fetch(payload: ScheduleBillingNightQueryDto): Promise<PaginationDto<ScheduleBillingNight>> {
    const query = this.createQueryBuilder('n')
    if (payload.runDate) query.andWhere('n.runDate = :d', { d: payload.runDate })
    query.orderBy('n.runDate', 'DESC')
    return this.applyPagination(query, {})
  }
}
