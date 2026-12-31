import { Module } from '@nestjs/common'

import { SrsAuthModule } from '../auth/srs-auth.module'
import { SrsBillingModule } from '../billing/srs-billing.module'
import { WorkOrdersListController } from './controller/work-orders-list.controller'
import { WorkOrdersLookupController } from './controller/work-orders-lookup.controller'
import { WorkOrdersScreenController } from './controller/work-orders-screen.controller'
import { WorkOrdersListCore } from './service/work-orders-list.core'
import { WorkOrdersListService } from './service/work-orders-list.service'
import { WorkOrdersLookupService } from './service/work-orders-lookup.service'
import { WorkOrdersReadCore } from './service/work-orders-read.core'
import { WorkOrdersScreenService } from './service/work-orders-screen.service'
import { WorkOrdersAccessService } from './work-orders-access.service'

/**
 * Work Orders en PRO (plans/plan-migracion-wo-v0). La etapa 0 trajo la puerta de la pantalla y los combos de los filtros
 * (plans/plan-wo-v0-e0-preparacion, T5); la etapa 1 (plans/plan-wo-v0-e1-lista), la lista (`WorkOrdersListService` es la
 * puerta y `WorkOrdersListCore` el núcleo, que no conoce el pedido HTTP) y lo demás que la pantalla lee: `/config` con el
 * mapa por dealer, el detalle, el historial, el acceso a los archivos, el combo de contactos, los avisos y el registro de
 * acceso (`WorkOrdersScreenService` es la puerta y `WorkOrdersReadCore` el núcleo). Las acciones llegan con las etapas
 * siguientes.
 */
@Module({
  // SrsBillingModule: el SQL de los combos es de Billing (`InvoiceService.…Core`); acá solo va la puerta.
  imports: [SrsAuthModule, SrsBillingModule],
  providers: [WorkOrdersAccessService, WorkOrdersLookupService, WorkOrdersListCore, WorkOrdersListService, WorkOrdersReadCore, WorkOrdersScreenService],
  // El orden importa en Express: las rutas fijas (`/config`, `/lookups/…`) no chocan con `/:idInvoice/…` porque esas
  // llevan un segundo tramo fijo distinto (`detail`, `log`, `files-access`).
  controllers: [WorkOrdersLookupController, WorkOrdersListController, WorkOrdersScreenController],
  exports: [WorkOrdersAccessService],
})
export class SrsWorkOrdersModule {}
