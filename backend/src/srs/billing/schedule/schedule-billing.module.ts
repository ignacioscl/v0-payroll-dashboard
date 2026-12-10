import { Module } from '@nestjs/common'

import { EmailModule } from '../../../commons/email/email.module'
import { ScheduleBillingNightModule } from '../../../features/schedule-billing-night/schedule-billing-night.module'
import { ScheduleBillingRunModule } from '../../../features/schedule-billing-run/schedule-billing-run.module'
import { SrsInvoiceStatementScheduleModule } from '../../../features/srs-invoice-statement-schedule/srs-invoice-statement-schedule.module'
import { SrsInvoiceStatementModule } from '../../../features/srs-invoice-statement/srs-invoice-statement.module'
import { SrsBillingModule } from '../srs-billing.module'
import { ScheduleBillingPhpClient } from './schedule-billing-php-client'
import { ScheduleBillingJob } from './schedule-billing.job'

/**
 * El job `schedule-billing` y sus piezas (plans/plan-schedule-billing-v0, §8.4). Lo registra `JobsModule`, que también
 * tiene el programador de la noche (usa el runner).
 */
@Module({
  imports: [
    SrsInvoiceStatementModule,
    SrsInvoiceStatementScheduleModule,
    SrsBillingModule,
    ScheduleBillingRunModule,
    ScheduleBillingNightModule,
    EmailModule,
  ],
  providers: [ScheduleBillingJob, ScheduleBillingPhpClient],
  exports: [ScheduleBillingJob],
})
export class ScheduleBillingModule {}
