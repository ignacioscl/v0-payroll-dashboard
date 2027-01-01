import type { SqlRunner } from '../shared/mysql-result'
import type { SrsContext } from '../auth/srs-auth-context.service'
import { CONTRATISTA_TYPE_COMPANY, ROL_ADMIN_COMPANY, ROL_ADMIN_GENERAL } from '../auth/srs-external-session'

/**
 * Quién mira la lista de Work Orders (plans/plan-wo-v0-e1-lista, §7.1, D-L y §15): lo que legacy lee del usuario de la
 * sesión para decidir qué WO ve. Se arma **solo acá** y lo recibe el núcleo (`WorkOrdersListCore`), que no conoce el
 * pedido HTTP ni la puerta de la pantalla: por eso la empresa llega como argumento (la que devolvió la puerta).
 *
 * PAREJA en PHP (un cambio en una va en la otra):
 * - L-046, alcance por usuario: `InvoiceService::load` (`public/php/services/InvoiceService.php:61-78`).
 * - L-047, Quick WO: `Usuario::getDealersIdWithQuickWo` (`public/php/pojos/Usuario.php:543-568`) y
 *   `public/modulos/invoices/api/api.datatable.php:172-178`.
 * - L-048, WO que el interno no ve todavía: `api.datatable.php:181-183` (`isUserDealer != 1`).
 */
export interface WoViewer {
  idUsuario: number
  /** Rol efectivo de la sesión (`SrsContext.idRol`): 1 Admin General, 2 Admin Company (por `USUARIO_ROL_REL`). */
  idRol: number
  /** La empresa (proveedor) de la sesión: el `id_dealer_provider` de toda consulta. */
  idCompany: number
  /** `IS_USER_DEALER(usuario)` (`UsuarioDao.php:522`). Decide L-047 y L-048: valen para quien **no** lo es, admins incluidos. */
  isUserDealer: boolean
  /** `$usr->empresa->empresa->isTypeCompany()`: la matriz de la empresa de la sesión es de tipo dealer. */
  sessionCompanyIsDealerType: boolean
  /** `$usr->contratistaOwner->empresa->isTypeCompany()`: la matriz de la empresa dueña del usuario es de tipo dealer. */
  ownerCompanyIsDealerType: boolean
  /** Dealers donde alguna fila de rol vigente del usuario tiene «Quick WO» (vacío para un usuario dealer: no le aplica). */
  quickWoDealerIds: number[]
}

/** Admin General o Admin Company: sin alcance por usuario (L-046). */
export function isWoAdminViewer(viewer: Pick<WoViewer, 'idRol'>): boolean {
  return viewer.idRol === ROL_ADMIN_GENERAL || viewer.idRol === ROL_ADMIN_COMPANY
}

/**
 * Las tres ramas de L-046 (`InvoiceService.php:66-77`):
 * - `none`: administradores, y el tercer caso de legacy (sesión en un detailer con usuario cuya dueña es de tipo dealer).
 * - `services`: sesión en una empresa de tipo dealer → solo WO con algún servicio asignado al usuario.
 * - `dealers`: ni la dueña ni la de la sesión son de tipo dealer → `RESTRICTION_DEALER_V2`.
 */
export type WoUserScope = 'none' | 'services' | 'dealers'

export function woUserScope(viewer: Pick<WoViewer, 'idRol' | 'sessionCompanyIsDealerType' | 'ownerCompanyIsDealerType'>): WoUserScope {
  if (isWoAdminViewer(viewer)) return 'none'
  if (viewer.sessionCompanyIsDealerType) return 'services'
  if (!viewer.ownerCompanyIsDealerType) return 'dealers'
  return 'none'
}

const isDealerType = (type: unknown) => type != null && Number(type) === CONTRATISTA_TYPE_COMPANY

/**
 * Arma el `WoViewer` con las mismas lecturas que legacy. `idCompany` es la empresa de la sesión ya revisada por quien
 * llama (la puerta de la pantalla, o una prueba del núcleo).
 */
export async function loadWoViewer(
  db: SqlRunner,
  ctx: Pick<SrsContext, 'idUsuario' | 'idRol' | 'isUserDealer'>,
  idCompany: number,
): Promise<WoViewer> {
  const session: Array<{ parentType: unknown }> = await db.query(
    `SELECT p.type AS parentType
       FROM CONTRATISTA c
       LEFT JOIN CONTRATISTA p ON p.id = c.id_empresa
      WHERE c.id = ?
      LIMIT 1`,
    [idCompany],
  )
  const owner: Array<{ parentType: unknown }> = await db.query(
    `SELECT oe.type AS parentType
       FROM usuarios u
       LEFT JOIN CONTRATISTA o  ON o.id = u.id_contratista_owner
       LEFT JOIN CONTRATISTA oe ON oe.id = o.id_empresa
      WHERE u.id_usuario = ?
      LIMIT 1`,
    [ctx.idUsuario],
  )

  // Filas de rol vigentes (`RolDao::loadRolRel`: `ROL.estado = 1`) con Quick WO; el dealer es el asignado en la fila.
  let quickWoDealerIds: number[] = []
  if (!ctx.isUserDealer) {
    const rows: Array<{ idDealer: unknown }> = await db.query(
      `SELECT DISTINCT rr.id_dealer_asigned AS idDealer
         FROM USUARIO_ROL_REL rr
         JOIN ROL r ON r.id_rol = rr.id_rol
        WHERE rr.id_usuario = ?
          AND r.estado = 1
          AND rr.has_quick_wo = 1
          AND rr.id_dealer_asigned > 0
        ORDER BY rr.id_dealer_asigned`,
      [ctx.idUsuario],
    )
    quickWoDealerIds = rows.map((r) => Number(r.idDealer)).filter((id) => Number.isInteger(id) && id > 0)
  }

  return {
    idUsuario: ctx.idUsuario,
    idRol: ctx.idRol,
    idCompany,
    isUserDealer: ctx.isUserDealer === true,
    sessionCompanyIsDealerType: isDealerType(session[0]?.parentType),
    ownerCompanyIsDealerType: isDealerType(owner[0]?.parentType),
    quickWoDealerIds,
  }
}
