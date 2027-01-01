import { ForbiddenException, Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

import { SRS_CONNECTION } from '../srs.datasource'
import type { SqlRunner } from '../shared/mysql-result'
import { SrsContext } from '../auth/srs-auth-context.service'
import { CONTRATISTA_TYPE_COMPANY, ROL_ADMIN_GENERAL, loadCompanyTypes } from '../auth/srs-external-session'
import { ROL_ACCION_WO_MODULE_ACCESS, SrsPermissionRepository } from '../auth/srs-permission.repository'

/**
 * La puerta de la pantalla Work Orders de PRO (plans/plan-wo-v0-e0-preparacion, T5 y D7; D15 y D16 del plan maestro,
 * plans/plan-migracion-wo-v0). Todo lo que la pantalla pide pasa primero por `assertScreenAccess`, que revisa:
 *
 * 1. «Work Orders > Module Access».
 * 2. Quién entra: hasta el cierre de la etapa 5, solo el Admin General (`WORK_ORDERS_ONLY_ROL`).
 * 3. La empresa de la sesión. Para el Admin General es **la que eligió en legacy, tomada del token firmado**: legacy
 *    guarda ahí el número de la empresa al entrar y al cambiar de empresa (`UsuarioService.php:160-161`, `:427-448`).
 *    No se toma de `ctx.idDealerProvider`: para el Admin General ese sale de un encabezado que arma el proxy de PRO con
 *    una cookie sin firmar. Tiene que ser una empresa que el selector de legacy le ofrece (activa y de las que se eligen
 *    al entrar: `UsuarioService::getSwitchableDealersFilter`).
 * 4. El lado: solo el del proveedor. Lo decide el tipo de la empresa matriz de la elegida y, si no tiene, el propio (como
 *    `PayrollDealerScopeService::isCompanyTypeCompany` de legacy). Empresa de tipo dealer, o tipo que no se puede
 *    determinar: 403. El lado del dealer llega con la etapa 6.
 *
 * Devuelve la empresa de la sesión: **con esa se filtra cada consulta de Work Orders**, no con `ctx.idDealerProvider` ni
 * con la condición de «sesión interna» de Billing.
 */

/**
 * Quién ve Work Orders en PRO **hasta el cierre de la etapa 5** de la migración: solo el Admin General (D15 del plan
 * maestro). Al cerrar la etapa 5 se saca este corte y entran los que tienen el permiso; ese cambio trae cómo se resuelve
 * la empresa de un usuario que no es Admin General.
 */
export const WORK_ORDERS_ONLY_ROL = ROL_ADMIN_GENERAL

/** `CONTRATISTA.tipo_empresa` de las empresas que se eligen al entrar (`Contratista::$TIPO_DEALER`). */
const CONTRATISTA_TIPO_SELECTABLE = 1

export const WO_NO_COMPANY_MESSAGE = 'Work Orders: this session has no company selected. Sign in again from the company selector.'
export const WO_COMPANY_NOT_VERIFIED_MESSAGE = 'Work Orders: the company of this session could not be verified.'

/** La sesión de Work Orders ya revisada. */
export interface WorkOrdersSession {
  /** La empresa (proveedor) de la sesión: el `id_dealer_provider` de toda consulta de Work Orders. */
  idCompany: number
}

/**
 * La empresa de la sesión de Work Orders y su lado (puntos 2 a 4). Separada del permiso para poder probarla con una base
 * simulada (`work-orders-access.spec.ts`).
 */
export async function resolveWorkOrdersSession(
  ctx: Pick<SrsContext, 'idRol' | 'idUsuarioRolrel'>,
  db: SqlRunner,
): Promise<WorkOrdersSession> {
  if (ctx.idRol !== WORK_ORDERS_ONLY_ROL) throw new ForbiddenException('Forbidden')

  // Admin General: el token trae en `idUsuarioRolrel` el número de la empresa elegida. Sin selección (el salto desde
  // legacy puede llegar así: `PayrollDashboardSsoService.php:199-210`), 403 con el motivo.
  const idCompany = Number(ctx.idUsuarioRolrel ?? 0)
  if (!Number.isInteger(idCompany) || idCompany <= 0) throw new ForbiddenException(WO_NO_COMPANY_MESSAGE)

  const selectable: unknown[] = await db.query(
    'SELECT c.id AS id FROM CONTRATISTA c WHERE c.id = ? AND c.estado = 1 AND c.tipo_empresa = ? LIMIT 1',
    [idCompany, CONTRATISTA_TIPO_SELECTABLE],
  )
  if (!selectable.length) throw new ForbiddenException(WO_COMPANY_NOT_VERIFIED_MESSAGE)

  const type = (await loadCompanyTypes(db, [idCompany])).get(idCompany)
  if (type == null) throw new ForbiddenException(WO_COMPANY_NOT_VERIFIED_MESSAGE)
  // Lado del dealer: etapa 6.
  if (type === CONTRATISTA_TYPE_COMPANY) throw new ForbiddenException('Forbidden')

  return { idCompany }
}

@Injectable()
export class WorkOrdersAccessService {
  constructor(
    @InjectDataSource(SRS_CONNECTION) private readonly srs: DataSource,
    private readonly permissions: SrsPermissionRepository,
  ) {}

  /** 403 si la sesión no puede usar Work Orders; si puede, la empresa con la que se filtra todo. */
  async assertScreenAccess(ctx: SrsContext): Promise<WorkOrdersSession> {
    await this.permissions.assertRolAccion(ctx, ROL_ACCION_WO_MODULE_ACCESS)
    return resolveWorkOrdersSession(ctx, this.srs)
  }
}
