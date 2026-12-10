import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'

import { BaseRepository } from 'src/commons/repository/base.repository'
import { PaginationDto } from 'src/commons/pagination/Pagination.dto'
import { InvoiceStatementScheduleQueryDto } from '../dto/invoice-statement-schedule.dto'
import { InvoiceStatementSchSelSerRel } from '../entity/invoice-statement-sch-sel-ser-rel.entity'

/** `INVOICE_STATEMENT_SCH_SEL_SER_REL` (servicios elegidos de una regla «Selected Services»). */
@Injectable()
export class InvoiceStatementSchSelSerRelRepository extends BaseRepository<
  InvoiceStatementSchSelSerRel,
  InvoiceStatementScheduleQueryDto
> {
  constructor(
    @InjectRepository(InvoiceStatementSchSelSerRel)
    private readonly _: Repository<InvoiceStatementSchSelSerRel>,
  ) {
    super(_.target, _.manager, _.queryRunner)
  }

  public async fetch(payload: InvoiceStatementScheduleQueryDto): Promise<PaginationDto<InvoiceStatementSchSelSerRel>> {
    const query = this.createQueryBuilder('t')
    if (payload.id != null) query.andWhere('t.id = :id', { id: payload.id })
    query.orderBy('t.id', 'ASC')
    return this.applyPagination(query, {})
  }
}
