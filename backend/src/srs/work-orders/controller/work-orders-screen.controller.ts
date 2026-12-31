/* eslint-disable @typescript-eslint/no-explicit-any */
import { Controller, Get, Headers, HttpCode, Inject, Param, ParseIntPipe, Post, Query, Req } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'

import { OwnCompanyScope } from '../../../commons/decorator/own-company-scope.decorator'
import {
  WorkOrderContactsResponse,
  WorkOrderDetail,
  WorkOrderFilesAccess,
  WorkOrderLog,
  WorkOrderNotices,
  WorkOrdersConfigResponse,
  WorkOrdersContactsQueryDto,
  WorkOrdersDealersQueryDto,
} from '../dto/work-orders-screen.dto'
import { WO_CLIENT_IP_HEADER } from '../work-orders-access-log'
import { WorkOrdersScreenService } from '../service/work-orders-screen.service'

/**
 * Work Orders en PRO: lo que la pantalla lee además de la lista (plans/plan-wo-v0-e1-lista, T2 y T3). La puerta de la
 * pantalla la revisa el service en cada método. El front lo pide por el proxy común: `/api/srs-kpis/work-orders/…`.
 * Todo `:idInvoice` pasa por `ParseIntPipe` (lo exige `routes.spec.ts`).
 */
@Controller('/srs/work-orders')
// La empresa sale del token y la revisa la puerta: el guard no corta si el contexto general no la resolvió.
@OwnCompanyScope()
@ApiTags('SRS Work Orders')
@ApiBearerAuth()
export class WorkOrdersScreenController {
  constructor(@Inject(WorkOrdersScreenService) private readonly service: WorkOrdersScreenService) {}

  /** Refresco, banderas de la empresa, permisos de los filtros y qué ve el usuario en cada dealer. No escribe nada. */
  @Get('/config')
  config(@Req() request: any, @Query() query: WorkOrdersDealersQueryDto): Promise<WorkOrdersConfigResponse> {
    return this.service.config(request.srsContext, query)
  }

  /** Servicios agregados, Service Reminders y repeticiones de los dealers elegidos. */
  @Get('/notices')
  notices(@Req() request: any, @Query() query: WorkOrdersDealersQueryDto): Promise<WorkOrderNotices> {
    return this.service.notices(request.srsContext, query)
  }

  /** Salesperson, Service Advisor o Technician de los dealers elegidos (filtro SP/SA/Tech). */
  @Get('/lookups/contacts')
  contacts(@Req() request: any, @Query() query: WorkOrdersContactsQueryDto): Promise<WorkOrderContactsResponse> {
    return this.service.contacts(request.srsContext, query)
  }

  /**
   * El registro de acceso a la pantalla: responde 204 siempre que la sesión pueda ver Work Orders. La IP sale solo del
   * encabezado interno que arma la ruta de Next.
   */
  @Post('/access-log')
  @HttpCode(204)
  async accessLog(@Req() request: any, @Headers(WO_CLIENT_IP_HEADER) clientIp: unknown): Promise<void> {
    await this.service.accessLog(request.srsContext, clientIp)
  }

  /** Cabecera del detalle y tabla SERVICES/INVOICES. */
  @Get('/:idInvoice/detail')
  detail(@Req() request: any, @Param('idInvoice', ParseIntPipe) idInvoice: number): Promise<WorkOrderDetail> {
    return this.service.detail(request.srsContext, idInvoice)
  }

  /** Historial de cambios. */
  @Get('/:idInvoice/log')
  log(@Req() request: any, @Param('idInvoice', ParseIntPipe) idInvoice: number): Promise<WorkOrderLog> {
    return this.service.log(request.srsContext, idInvoice)
  }

  /** Solo para las rutas de Next de fotos y adjuntos: `{ idCar, env }` si la WO es del usuario. */
  @Get('/:idInvoice/files-access')
  filesAccess(@Req() request: any, @Param('idInvoice', ParseIntPipe) idInvoice: number): Promise<WorkOrderFilesAccess> {
    return this.service.filesAccess(request.srsContext, idInvoice)
  }
}
