import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

import { SRS_CONNECTION } from '../../srs.datasource'
import { SrsContext } from '../../auth/srs-auth-context.service'
import { SrsPermissionRepository } from '../../auth/srs-permission.repository'
import {
  WO_LIST_DEFAULT_PAGE_SIZE,
  WorkOrdersFilterDto,
  WorkOrdersListBodyDto,
  WorkOrdersListResponse,
  WorkOrdersSummaryResponse,
  toWorkOrdersFilter,
} from '../dto/work-orders-list.dto'
import { WorkOrdersAccessService } from '../work-orders-access.service'
import { WoOpened, openWoViewer, woListViewOf } from '../work-orders-open'
import { WorkOrdersListCore } from './work-orders-list.core'

/**
 * La **puerta** de la lista de Work Orders (plans/plan-wo-v0-e1-lista, §7.1 y D-L): cada método empieza con
 * `WorkOrdersAccessService.assertScreenAccess` (permiso «Work Orders > Module Access», solo Admin General hasta la etapa
 * 5, empresa del token, lado proveedor), arma el `WoViewer` con la empresa que devolvió la puerta y delega en el núcleo.
 *
 * Con el mapa por dealer (§7.3): la lista vacía las celdas que el usuario no ve en el dealer de cada WO, un filtro por una
 * columna que no ve se ignora o deja afuera los dealers donde no la ve (§15, §16 M7), y el resumen no suma lo que no ve.
 */
@Injectable()
export class WorkOrdersListService {
  constructor(
    @InjectDataSource(SRS_CONNECTION) private readonly srs: DataSource,
    private readonly access: WorkOrdersAccessService,
    private readonly permissions: SrsPermissionRepository,
    private readonly core: WorkOrdersListCore,
  ) {}

  async list(ctx: SrsContext, body: WorkOrdersListBodyDto): Promise<WorkOrdersListResponse> {
    const opened = await this.open(ctx)
    const filter = toWorkOrdersFilter(body)
    const page = { offset: body.offset ?? 0, limit: body.limit ?? WO_LIST_DEFAULT_PAGE_SIZE }
    return this.core.list(opened.viewer, filter, page, woListViewOf(opened, filter.dealerIds))
  }

  async summary(ctx: SrsContext, body: WorkOrdersFilterDto): Promise<WorkOrdersSummaryResponse> {
    const opened = await this.open(ctx)
    const filter = toWorkOrdersFilter(body)
    return this.core.summary(opened.viewer, filter, woListViewOf(opened, filter.dealerIds))
  }

  /** La puerta, quién mira y lo que ve en cada dealer. */
  private async open(ctx: SrsContext): Promise<WoOpened> {
    const session = await this.access.assertScreenAccess(ctx)
    return openWoViewer(this.srs, this.permissions, ctx, session.idCompany)
  }
}
