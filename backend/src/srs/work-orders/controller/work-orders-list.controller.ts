/* eslint-disable @typescript-eslint/no-explicit-any */
import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'

import { OwnCompanyScope } from '../../../commons/decorator/own-company-scope.decorator'
import { WorkOrdersFilterDto, WorkOrdersListBodyDto, WorkOrdersListResponse, WorkOrdersSummaryResponse } from '../dto/work-orders-list.dto'
import { WorkOrdersListService } from '../service/work-orders-list.service'

/**
 * Work Orders en PRO: la lista (plans/plan-wo-v0-e1-lista, T1). Solo lee: `POST` porque el filtro viaja en el cuerpo
 * (listas de dealers, departamentos y servicios), y responde 200. La puerta de la pantalla la revisa el service en cada
 * método. El front lo pide por el proxy común: `/api/srs-kpis/work-orders/list` y `/summary`.
 */
@Controller('/srs/work-orders')
// La empresa sale del token y la revisa la puerta: el guard no corta si el contexto general no la resolvió.
@OwnCompanyScope()
@ApiTags('SRS Work Orders')
@ApiBearerAuth()
export class WorkOrdersListController {
  constructor(@Inject(WorkOrdersListService) private readonly service: WorkOrdersListService) {}

  /** Una tanda de la lista: `{ rows, hasMore }`. */
  @Post('/list')
  @HttpCode(200)
  list(@Req() request: any, @Body() body: WorkOrdersListBodyDto): Promise<WorkOrdersListResponse> {
    return this.service.list(request.srsContext, body)
  }

  /** Cantidad y total de todo el filtro: `{ count, total }`. */
  @Post('/summary')
  @HttpCode(200)
  summary(@Req() request: any, @Body() body: WorkOrdersFilterDto): Promise<WorkOrdersSummaryResponse> {
    return this.service.summary(request.srsContext, body)
  }
}
