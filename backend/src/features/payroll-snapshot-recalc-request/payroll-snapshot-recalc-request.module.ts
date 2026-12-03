import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { PayrollSnapshotRecalcRequest } from './entity/payroll-snapshot-recalc-request.entity'
import { PayrollSnapshotRecalcRequestRepository } from './repository/payroll-snapshot-recalc-request.repository'
import { PayrollSnapshotRecalcRequestService } from './service/payroll-snapshot-recalc-request.service'

/** `PAYROLL_SNAPSHOT_RECALC_REQUEST` en la conexión default (misma base que el PHP, migration 041). */
@Module({
  imports: [TypeOrmModule.forFeature([PayrollSnapshotRecalcRequest])],
  providers: [PayrollSnapshotRecalcRequestRepository, PayrollSnapshotRecalcRequestService],
  exports: [PayrollSnapshotRecalcRequestService],
})
export class PayrollSnapshotRecalcRequestModule {}
