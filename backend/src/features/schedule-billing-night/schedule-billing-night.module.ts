import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { JOBS_CONNECTION } from '../../jobs/jobs.datasource'
import { ScheduleBillingNight } from './entity/schedule-billing-night.jobsentity'
import { ScheduleBillingNightRepository } from './repository/schedule-billing-night.repository'
import { ScheduleBillingNightService } from './service/schedule-billing-night.service'

/** `srssui5_srs_jobs.SCHEDULE_BILLING_NIGHT` (migration 043). */
@Module({
  imports: [TypeOrmModule.forFeature([ScheduleBillingNight], JOBS_CONNECTION)],
  providers: [ScheduleBillingNightRepository, ScheduleBillingNightService],
  exports: [ScheduleBillingNightService],
})
export class ScheduleBillingNightModule {}
