import { Injectable, Logger } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

import { SRS_CONNECTION } from '../../srs.datasource'
import { SrsContext } from '../../auth/srs-auth-context.service'
import { ROL_ACCION_BILLING_DISTRICT, ROL_ACCION_WO_VIEW_PIECEWORK, SrsPermissionRepository } from '../../auth/srs-permission.repository'
import {
  WorkOrdersConfigResponse,
  WorkOrdersContactsQueryDto,
  WorkOrdersDealersQueryDto,
  buildContactsFilter,
  requireDealerIds,
} from '../dto/work-orders-screen.dto'
import { WorkOrdersAccessService } from '../work-orders-access.service'
import { recordWoAccess } from '../work-orders-access-log'
import { woListRefreshSeconds, woPromiseRowHighlightCompanies, woStatusAltNamesCompanies } from '../work-orders-env'
import { WoOpened, openWoViewer } from '../work-orders-open'
import {
  WorkOrderContactsResponse,
  WorkOrderDetail,
  WorkOrderFilesAccess,
  WorkOrderLog,
  WorkOrderNotices,
  WorkOrdersReadCore,
} from './work-orders-read.core'

interface CompanyFlags {
  hasFinalInspect: boolean
  hasInternalInspect: boolean
  hasNotify: boolean
}

/**
 * La **puerta** de las lecturas de la pantalla Work Orders además de la lista (plans/plan-wo-v0-e1-lista, §7.1, T2 y T3):
 * `/config`, el detalle, el historial, el acceso a los archivos, el combo de contactos, los avisos y el registro de
 * acceso. Cada método empieza con `WorkOrdersAccessService.assertScreenAccess`; lo que consulta lo hace el núcleo
 * (`WorkOrdersReadCore`) con la empresa que devolvió la puerta.
 */
@Injectable()
export class WorkOrdersScreenService {
  private readonly logger = new Logger(WorkOrdersScreenService.name)

  constructor(
    @InjectDataSource(SRS_CONNECTION) private readonly srs: DataSource,
    private readonly access: WorkOrdersAccessService,
    private readonly permissions: SrsPermissionRepository,
    private readonly core: WorkOrdersReadCore,
  ) {}

  /**
   * Lo que la pantalla necesita para dibujarse. **No escribe nada** (el registro de acceso va aparte: §17 G1). `dealerIds`
   * se acepta y no recorta: el mapa trae todos los dealers del usuario, y uno que no está es «todo en falso».
   */
  async config(ctx: SrsContext, _query: WorkOrdersDealersQueryDto): Promise<WorkOrdersConfigResponse> {
    const opened = await this.open(ctx)
    const idCompany = opened.viewer.idCompany
    const [company, districtFilter] = await Promise.all([this.companyFlags(idCompany), this.permissions.userHasRolAccion(ctx, ROL_ACCION_BILLING_DISTRICT)])
    return {
      refreshSeconds: woListRefreshSeconds(),
      company: {
        ...company,
        altStatusNames: woStatusAltNamesCompanies().includes(idCompany),
        promiseRowHighlight: woPromiseRowHighlightCompanies().includes(idCompany),
      },
      permissions: { districtFilter, surveyFilters: opened.surveyFilters },
      view: {
        hasMap: opened.view.hasMap,
        fallback: opened.view.fallback,
        byDealer: opened.view.byDealer === null ? null : Object.fromEntries(Object.entries(opened.view.byDealer).map(([id, flags]) => [String(id), flags])),
      },
    }
  }

  async detail(ctx: SrsContext, idInvoice: number): Promise<WorkOrderDetail> {
    const opened = await this.open(ctx)
    return this.core.detail(opened.viewer, opened.view, idInvoice)
  }

  async log(ctx: SrsContext, idInvoice: number): Promise<WorkOrderLog> {
    const opened = await this.open(ctx)
    // Sin «Work Orders > View Piecework» no van las filas de piecework por empleado (`api.invoice.php:877`).
    const viewPiecework = await this.permissions.userHasRolAccion(ctx, ROL_ACCION_WO_VIEW_PIECEWORK)
    return this.core.log(opened.viewer, idInvoice, { viewPiecework })
  }

  async filesAccess(ctx: SrsContext, idInvoice: number): Promise<WorkOrderFilesAccess> {
    const opened = await this.open(ctx)
    return this.core.filesAccess(opened.viewer, idInvoice)
  }

  async contacts(ctx: SrsContext, query: WorkOrdersContactsQueryDto): Promise<WorkOrderContactsResponse> {
    const opened = await this.open(ctx)
    return this.core.contacts(opened.viewer, buildContactsFilter(query))
  }

  async notices(ctx: SrsContext, query: WorkOrdersDealersQueryDto): Promise<WorkOrderNotices> {
    const opened = await this.open(ctx)
    const dealerIds = requireDealerIds(query)
    const company = await this.companyFlags(opened.viewer.idCompany)
    return this.core.notices(opened.viewer, dealerIds, { companyHasNotify: company.hasNotify })
  }

  /**
   * El registro de acceso (§17 G1, §18). Pasa la puerta como todo lo demás (quien no puede ver la pantalla recibe su 403);
   * de ahí en más **nada se propaga**: sin IP válida no registra, y un error de la base va al log del servidor.
   */
  async accessLog(ctx: SrsContext, clientIp: unknown): Promise<void> {
    await this.access.assertScreenAccess(ctx)
    try {
      await recordWoAccess(this.srs, ctx.idUsuario, clientIp)
    } catch (error) {
      this.logger.error(`Work Orders access log failed for user ${ctx.idUsuario}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** La puerta, quién mira y lo que ve en cada dealer. */
  private async open(ctx: SrsContext): Promise<WoOpened> {
    const session = await this.access.assertScreenAccess(ctx)
    return openWoViewer(this.srs, this.permissions, ctx, session.idCompany)
  }

  /** Inspección final e interna y «notify» de la empresa de la sesión (`dealerJson` de legacy). */
  private async companyFlags(idCompany: number): Promise<CompanyFlags> {
    const rows: Array<Record<string, unknown>> = await this.srs.query(
      'SELECT c.has_final_inspect AS finalInspect, c.has_internal_inspect AS internalInspect, c.has_notify_funcion AS notify FROM CONTRATISTA c WHERE c.id = ? LIMIT 1',
      [idCompany],
    )
    const r = rows[0] ?? {}
    return { hasFinalInspect: Number(r.finalInspect) === 1, hasInternalInspect: Number(r.internalInspect) === 1, hasNotify: Number(r.notify ?? 0) !== 0 }
  }
}
