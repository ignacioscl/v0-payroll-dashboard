import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { JOBS_CONNECTION } from '../../jobs/jobs.datasource'
import { ScheduleBillingRun } from './entity/schedule-billing-run.jobsentity'
import { ScheduleBillingRunRepository } from './repository/schedule-billing-run.repository'
import { ScheduleBillingRunService } from './service/schedule-billing-run.service'

/** `srssui5_srs_jobs.SCHEDULE_BILLING_RUN` (migration 043). */
@Module({
  imports: [TypeOrmModule.forFeature([ScheduleBillingRun], JOBS_CONNECTION)],
  providers: [ScheduleBillingRunRepository, ScheduleBillingRunService],
  exports: [ScheduleBillingRunService],
})
export class ScheduleBillingRunModule {}
