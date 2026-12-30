import { Module } from '@nestjs/common'

import { SrsAuthModule } from '../auth/srs-auth.module'
import { SrsBillingModule } from '../billing/srs-billing.module'
import { WorkOrdersLookupController } from './controller/work-orders-lookup.controller'
import { WorkOrdersLookupService } from './service/work-orders-lookup.service'
import { WorkOrdersAccessService } from './work-orders-access.service'

/**
 * Work Orders en PRO (plans/plan-migracion-wo-v0). En la etapa 0 trae la puerta de la pantalla y los combos de los
 * filtros (plans/plan-wo-v0-e0-preparacion, T5); la lista y las acciones llegan con las etapas siguientes.
 */
@Module({
  // SrsBillingModule: el SQL de los combos es de Billing (`InvoiceService.…Core`); acá solo va la puerta.
  imports: [SrsAuthModule, SrsBillingModule],
  providers: [WorkOrdersAccessService, WorkOrdersLookupService],
  controllers: [WorkOrdersLookupController],
  exports: [WorkOrdersAccessService],
})
export class SrsWorkOrdersModule {}
