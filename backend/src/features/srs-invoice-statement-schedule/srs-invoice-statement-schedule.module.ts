import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { InvoiceStatementSchSelSerRel } from './entity/invoice-statement-sch-sel-ser-rel.entity'
import { InvoiceStatementSchedule } from './entity/invoice-statement-schedule.entity'
import { InvoiceStatementSchSelSerRelRepository } from './repository/invoice-statement-sch-sel-ser-rel.repository'
import { InvoiceStatementScheduleRepository } from './repository/invoice-statement-schedule.repository'
import { InvoiceStatementScheduleService } from './service/invoice-statement-schedule.service'

/**
 * `INVOICE_STATEMENT_SCHEDULE` y su `*_REL` (plans/plan-schedule-billing-v0, §8.3), conexión principal. En la etapa 1
 * solo lo lee el job `schedule-billing`; la pantalla de la etapa 2 suma alta, edición y baja.
 */
@Module({
  imports: [TypeOrmModule.forFeature([InvoiceStatementSchedule, InvoiceStatementSchSelSerRel])],
  providers: [InvoiceStatementScheduleRepository, InvoiceStatementSchSelSerRelRepository, InvoiceStatementScheduleService],
  exports: [InvoiceStatementScheduleService],
})
export class SrsInvoiceStatementScheduleModule {}
