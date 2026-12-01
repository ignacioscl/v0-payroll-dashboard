import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'

import { SrsAuthModule } from 'src/srs/auth/srs-auth.module'
import { PaymentStatusModule } from 'src/srs/billing/payment-status/payment-status.module'
import { SrsBillingModule } from 'src/srs/billing/srs-billing.module'
import { SrsLogChangeModule } from '../srs-log-change/srs-log-change.module'
import { ReconciliationWriteController } from './controller/reconciliation-write.controller'
import { BillingWoRel } from './entity/billing-wo-rel.entity'
import { Billing } from './entity/billing.entity'
import { BillingWoRelRepository } from './repository/billing-wo-rel.repository'
import { BillingRepository } from './repository/billing.repository'
import { ReconciliationRulesRepository } from './repository/reconciliation-rules.repository'
import { BillingWoRelService } from './service/billing-wo-rel.service'
import { BillingService } from './service/billing.service'
import { ReconciliationFacadeService } from './service/reconciliation-facade.service'

/**
 * `BILLING` (el cheque) y su `*_REL`, conexión principal: la conciliación de Billing › Reconciliations
 * (plans/plan-reconciliations-v0, T3). Importa la lectura de billing (acceso, totales), el estado de pago y el Log;
 * nadie lo importa de vuelta (sin `forwardRef`).
 */
@Module({
  imports: [
    SrsAuthModule,
    SrsBillingModule,
    PaymentStatusModule,
    SrsLogChangeModule,
    TypeOrmModule.forFeature([Billing, BillingWoRel]),
  ],
  controllers: [ReconciliationWriteController],
  providers: [
    BillingRepository,
    BillingWoRelRepository,
    BillingService,
    BillingWoRelService,
    ReconciliationRulesRepository,
    ReconciliationFacadeService,
  ],
})
export class SrsBillingFeatureModule {}
