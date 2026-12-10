import { Inject, Injectable } from '@nestjs/common'
import { In } from 'typeorm'

import { GlobalBaseService } from 'src/commons/service/global.base.service'
import { RolAccionRelService } from 'src/features/srs-rol/service/rol-accion-rel.service'
import { UsuarioSrsQueryDto } from '../dto/usuario-srs.dto'
import { UsuarioSrs } from '../entity/usuario-srs.entity'
import { UsuarioSrsRepository } from '../repository/usuario-srs.repository'

@Injectable()
export class UsuarioSrsService extends GlobalBaseService<UsuarioSrs, UsuarioSrsQueryDto> {
  constructor(
    @Inject(UsuarioSrsRepository) private readonly repository: UsuarioSrsRepository,
    @Inject(RolAccionRelService) private readonly rolePerms: RolAccionRelService,
  ) {
    super()
  }

  protected getRepository(): UsuarioSrsRepository {
    return this.repository
  }

  async userHasRolAccion(idUsuario: number, idAccion: number): Promise<boolean> {
    const user = await this.repository.findOne({ where: { idUsuario } })
    if (!user) return false
    if (user.idRol === 1 || user.idRol === 2) return true
    // Admin Company lives in USUARIO_ROL_REL (rol 2); usuarios.id_rol is NULL on real rows.
    // Same rule as SrsAuthContextService.resolveContext.
    const companyAdmin = await this.repository.query(
      `SELECT 1 AS ok FROM USUARIO_ROL_REL urr WHERE urr.id_usuario = ? AND urr.id_rol = 2 LIMIT 1`,
      [idUsuario],
    )
    if (companyAdmin.length > 0) return true
    if (!user.idRolSystemV2 || user.idRolSystemV2 < 1) return false
    const count = await this.rolePerms.countForRoleAndAccion(user.idRolSystemV2, idAccion)
    return count > 0
  }

  /** Empleados de la empresa con un rol cuyo nombre contiene `fragment` (p. ej. 'tint' → «Tinter»), borrados incluidos. */
  idsWithRoleNameLike(idCompania: number, fragment: string): Promise<number[]> {
    return this.repository.idsWithRoleNameLike(idCompania, fragment)
  }

  /** Los vendors activos con su nombre: el combo «Vendor» de la expense Piecework (tema 4 de plan-reunion-juan-18-11). */
  activeVendors(idCompania: number): Promise<{ id: number; name: string; thumbnailUuid: string | null; logoImg: string | null }[]> {
    return this.repository.activeVendors(idCompania)
  }

  /** Nombre y foto de estos usuarios de la empresa, borrados incluidos: los tinteros de By service (Window Tint Closing). */
  employeeCardsByIds(
    idCompania: number,
    ids: readonly number[],
  ): Promise<{ id: number; name: string; thumbnailUuid: string | null; logoImg: string | null }[]> {
    return this.repository.employeeCardsByIds(idCompania, ids)
  }

  /** Usuarios activos con el rol: si hay alguno, el rol no se puede eliminar. */
  countActiveAssignedToRole(idRol: number): Promise<number> {
    return this.repository.countActiveAssignedToRole(idRol)
  }

  async mapNombresByIds(ids: number[]): Promise<Map<number, string>> {
    const map = new Map<number, string>()
    const uniq = Array.from(new Set(ids.map(Number).filter((n) => n > 0)))
    if (!uniq.length) return map
    const rows = await this.repository.find({ where: { idUsuario: In(uniq) } })
    for (const u of rows) {
      map.set(u.idUsuario, (u.nombre ?? '').trim() || `#${u.idUsuario}`)
    }
    return map
  }
}
