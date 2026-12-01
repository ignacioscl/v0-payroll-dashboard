import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'

import { BaseRepository } from 'src/commons/repository/base.repository'
import { PaginationDto } from 'src/commons/pagination/Pagination.dto'
import { BillingQueryDto } from '../dto/billing-query.dto'
import { Billing } from '../entity/billing.entity'

/** `BILLING` (plans/plan-reconciliations-v0, T3). */
@Injectable()
export class BillingRepository extends BaseRepository<Billing, BillingQueryDto> {
  constructor(
    @InjectRepository(Billing)
    private readonly _: Repository<Billing>,
  ) {
    super(_.target, _.manager, _.queryRunner)
  }

  public async fetch(payload: BillingQueryDto): Promise<PaginationDto<Billing>> {
    const query = this.createQueryBuilder('t')
    if (payload.id != null) query.andWhere('t.id = :id', { id: payload.id })
    query.orderBy('t.id', 'DESC')
    return this.applyPagination(query, payload)
  }
}
