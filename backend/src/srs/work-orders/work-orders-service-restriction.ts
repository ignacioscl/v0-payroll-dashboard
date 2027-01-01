import type { SqlRunner } from '../shared/mysql-result'
import type { SrsContext } from '../auth/srs-auth-context.service'
import { CONTRATISTA_TYPE_COMPANY, ROL_ADMIN_COMPANY, ROL_ADMIN_GENERAL, ROL_TIPO_INTERNO } from '../auth/srs-external-session'

/**
 * ¿A este usuario se le muestran solo los servicios que tiene asignados? (plans/plan-wo-v0-e0-preparacion, T5 y D6).
 *
 * PAREJA en PHP: `GeneralUtils::needAccesServicesRestring($id_usuario)` (`public/php/utils/GeneralUtils.php`), como la
 * llama el combo de servicios de Work Orders, sin dealer (`public/modulos/invoices/api/api.datatable.services.php:67-69`).
 * Un cambio en una va en la otra en el mismo cambio. Si da «sí», el combo filtra con `ACCESS_SERVICE_USER`.
 *
 * 1. Admin General y Admin Company: no.
 * 2. Si la empresa matriz de la dueña del usuario es de tipo company (lado del dealer): sí.
 * 3. Si alguna de sus filas de rol vigentes (`ROL.estado = 1`) es de un rol que no es interno, o tiene «Quick WO»: sí.
 * 4. Si no: no. (La última rama de PHP mira «Quick WO» por dealer y este combo no le pasa dealer: no corre.)
 */
export async function needsServiceRestriction(ctx: Pick<SrsContext, 'idUsuario' | 'idRol'>, db: SqlRunner): Promise<boolean> {
  if (ctx.idRol === ROL_ADMIN_GENERAL || ctx.idRol === ROL_ADMIN_COMPANY) return false

  const owner: Array<{ ownerEmpresaType: unknown }> = await db.query(
    `SELECT oe.type AS ownerEmpresaType
       FROM usuarios u
       JOIN CONTRATISTA o  ON o.id = u.id_contratista_owner
       LEFT JOIN CONTRATISTA oe ON oe.id = o.id_empresa
      WHERE u.id_usuario = ?
      LIMIT 1`,
    [ctx.idUsuario],
  )
  if (owner.length && Number(owner[0].ownerEmpresaType) === CONTRATISTA_TYPE_COMPANY) return true

  const rels: Array<{ n: unknown }> = await db.query(
    `SELECT COUNT(*) AS n
       FROM USUARIO_ROL_REL rr
       JOIN ROL r ON r.id_rol = rr.id_rol
      WHERE rr.id_usuario = ?
        AND r.estado = 1
        AND (r.tipo IS NULL OR r.tipo <> ? OR rr.has_quick_wo = 1)`,
    [ctx.idUsuario, ROL_TIPO_INTERNO],
  )
  return Number(rels[0]?.n ?? 0) > 0
}
