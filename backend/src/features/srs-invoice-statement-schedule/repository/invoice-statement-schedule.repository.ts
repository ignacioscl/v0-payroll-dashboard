import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'

import { BaseRepository } from 'src/commons/repository/base.repository'
import { PaginationDto } from 'src/commons/pagination/Pagination.dto'
import { InvoiceStatementScheduleQueryDto } from '../dto/invoice-statement-schedule.dto'
import { InvoiceStatementSchedule } from '../entity/invoice-statement-schedule.entity'

/** `INVOICE_STATEMENT_SCHEDULE` (las reglas de Schedule Billing). */
@Injectable()
export class InvoiceStatementScheduleRepository extends BaseRepository<
  InvoiceStatementSchedule,
  InvoiceStatementScheduleQueryDto
> {
  constructor(
    @InjectRepository(InvoiceStatementSchedule)
    private readonly _: Repository<InvoiceStatementSchedule>,
  ) {
    super(_.target, _.manager, _.queryRunner)
  }

  public async fetch(payload: InvoiceStatementScheduleQueryDto): Promise<PaginationDto<InvoiceStatementSchedule>> {
    const query = this.createQueryBuilder('s')
    if (payload.id != null) query.andWhere('s.id = :id', { id: payload.id })
    query.orderBy('s.id', 'DESC')
    return this.applyPagination(query, {})
  }
}
