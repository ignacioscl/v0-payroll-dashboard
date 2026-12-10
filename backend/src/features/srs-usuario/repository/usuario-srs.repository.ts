import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Brackets, Repository } from 'typeorm'

import { BaseRepository } from 'src/commons/repository/base.repository'
import { PaginationDto } from 'src/commons/pagination/Pagination.dto'
import { UsuarioSrsQueryDto } from '../dto/usuario-srs.dto'
import { UsuarioSrs } from '../entity/usuario-srs.entity'

@Injectable()
export class UsuarioSrsRepository extends BaseRepository<UsuarioSrs, UsuarioSrsQueryDto> {
  constructor(
    @InjectRepository(UsuarioSrs)
    private readonly _: Repository<UsuarioSrs>,
  ) {
    super(_.target, _.manager, _.queryRunner)
  }

  public async fetch(payload: UsuarioSrsQueryDto): Promise<PaginationDto<UsuarioSrs>> {
    const query = this.createQueryBuilder('u')
    if (payload.id != null) {
      query.andWhere('u.idUsuario = :id', { id: payload.id })
    }
    return this.applyPagination(query, payload)
  }

  /**
   * Usuarios activos que tienen el rol en USUARIO_ROL_REL, usuarios.id_rol o usuarios.id_rol_system_v2.
   * Es lo que bloquea eliminar un rol; mismo SQL que RolDao::countActiveUsersAssigned del PHP.
   */
  countActiveAssignedToRole(idRol: number): Promise<number> {
    return this.createQueryBuilder('u')
      .where('u.estado = 1')
      .andWhere('u.isInactive = 0')
      .andWhere(
        new Brackets((qb) => {
          qb.where('u.idRol = :idRol')
            .orWhere('u.idRolSystemV2 = :idRol')
            .orWhere(
              'EXISTS (SELECT 1 FROM USUARIO_ROL_REL urr WHERE urr.id_usuario = u.id_usuario AND urr.id_rol = :idRol)',
            )
        }),
      )
      .setParameters({ idRol })
      .getCount()
  }

  /**
   * Usuarios de la empresa con algún rol de la empresa cuyo nombre contiene `fragment` (sin mayúsculas).
   * Sin mirar `estado` ni `is_inactive`: un empleado borrado con ponchadas del período cuenta en el payroll
   * (Window Tint Closing, T3 de plans/plan-reporte-tint/PLAN.md: los tinteros son el rol «Tinter»).
   */
  async idsWithRoleNameLike(idCompania: number, fragment: string): Promise<number[]> {
    const rows: { id: unknown }[] = await this.query(
      `SELECT DISTINCT urr.id_usuario AS id
       FROM USUARIO_ROL_REL urr
       JOIN ROL r ON r.id_rol = urr.id_rol
       JOIN usuarios u ON u.id_usuario = urr.id_usuario
       WHERE r.id_compania_owner = ? AND u.id_contratista_owner = ? AND LOWER(r.nombre) LIKE ?`,
      [idCompania, idCompania, `%${fragment.toLowerCase()}%`],
    )
    return rows.map((r) => Number(r.id))
  }

  /**
   * Los vendors activos de la empresa con su nombre (combo «Vendor» de la expense Piecework, plans/plan-reunion-juan-
   * 18-11 tema 4). Un vendor borrado no se ofrece.
   */
  async activeVendors(idCompania: number): Promise<{ id: number; name: string; thumbnailUuid: string | null; logoImg: string | null }[]> {
    const rows: { id: unknown; name: unknown; thumbnailUuid: unknown; logoImg: unknown }[] = await this.query(
      `SELECT u.id_usuario AS id, u.nombre AS name, u.thumbnail_uuid AS thumbnailUuid, u.logo_img AS logoImg FROM usuarios u
        WHERE u.id_contratista_owner = ? AND u.is_vendor = 1 AND u.estado = 1
        ORDER BY u.nombre`,
      [idCompania],
    )
    // La foto (o las iniciales) del combo de empleados común: thumbnail de v0 y, si no, el logo del legacy.
    return rows.map(toEmployeeCard)
  }

  /**
   * Nombre (recortado) y foto de estos usuarios, solo los de la empresa (Window Tint Closing › By service, los tinteros
   * de cada servicio: plans/plan-wtc-by-service-tinteros T2). Sin mirar `estado` ni `is_vendor`: un tintero borrado
   * cuenta en el cierre y sale con su nombre.
   */
  async employeeCardsByIds(
    idCompania: number,
    ids: readonly number[],
  ): Promise<{ id: number; name: string; thumbnailUuid: string | null; logoImg: string | null }[]> {
    const uniq = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    if (!uniq.length) return []
    const rows: { id: unknown; name: unknown; thumbnailUuid: unknown; logoImg: unknown }[] = await this.query(
      `SELECT u.id_usuario AS id, TRIM(u.nombre) AS name, u.thumbnail_uuid AS thumbnailUuid, u.logo_img AS logoImg
         FROM usuarios u
        WHERE u.id_contratista_owner = ? AND u.id_usuario IN (${uniq.map(() => '?').join(',')})`,
      [idCompania, ...uniq],
    )
    return rows.map(toEmployeeCard)
  }
}

function toEmployeeCard(r: { id: unknown; name: unknown; thumbnailUuid: unknown; logoImg: unknown }) {
  return {
    id: Number(r.id),
    name: String(r.name ?? ''),
    thumbnailUuid: r.thumbnailUuid ? String(r.thumbnailUuid) : null,
    logoImg: r.logoImg ? String(r.logoImg) : null,
  }
}
