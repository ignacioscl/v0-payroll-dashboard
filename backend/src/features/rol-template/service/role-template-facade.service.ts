import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
} from '@nestjs/common'
import { Transactional } from 'typeorm-transactional'

import { SrsContext } from 'src/srs/auth/srs-auth-context.service'
import { Rol, ROL_ESTADO_ELIMINADO } from 'src/features/srs-rol/entity/rol.entity'
import { SrsRolService } from 'src/features/srs-rol/service/srs-rol.service'
import { RolAccionRelService } from 'src/features/srs-rol/service/rol-accion-rel.service'
import { RolAccionService } from 'src/features/srs-rol-accion/service/rol-accion.service'
import { UsuarioSrsService } from 'src/features/srs-usuario/service/usuario-srs.service'
import { ContratistaService } from 'src/features/srs-contratista/service/contratista.service'
import {
  AssignTemplateToRoleDto,
  CreateRolesFromTemplateDto,
  CreateRolTemplateDto,
  RolTemplateQueryDto,
  SetRolTemplatePermissionsDto,
  UpdateRolTemplateDto,
} from '../dto/rol-template.dto'
import { RolTemplateService } from './rol-template.service'
import { RolAccionRelTemplateService } from './rol-accion-rel-template.service'
import {
  RolActivityLogAction,
  RolActivityLogService,
} from './rol-activity-log.service'
import { diffIds, toNamed } from '../util/diff-named-ids'

/** Roles Admin > Role Templates */
export const ROL_ACCION_ROLE_TEMPLATES = 144
/** Roles Admin > list (filter “based on” uses template names). */
export const ROL_ACCION_ROLES_LIST = 42
/** Roles Admin > edit roles (mismo id que `srs-rol-facade.service.ts`; no se importa para no cruzar módulos). */
const ROL_ACCION_ROLES_EDIT = 43

/** Por qué un template no se puede asignar a un rol (lo muestra la ventana de PRO). */
export type AssignTemplateBlocked = 'dealer_taken' | 'no_dealer' | 'dealer_out_of_scope'

const ASSIGN_BLOCKED_MESSAGES: Record<AssignTemplateBlocked, string> = {
  dealer_taken: 'A role already exists for this template and dealer.',
  no_dealer: 'This external role has no dealer.',
  dealer_out_of_scope: "This role's dealer is out of scope for your company.",
}

/**
 * HTTP orchestration for role templates.
 * Owns only template (+ REL + LOG) services; other tables via imported feature services.
 */
@Injectable()
export class RoleTemplateFacadeService {
  private readonly logger = new Logger(RoleTemplateFacadeService.name)

  constructor(
    @Inject(RolTemplateService) private readonly templates: RolTemplateService,
    @Inject(RolAccionRelTemplateService) private readonly templatePerms: RolAccionRelTemplateService,
    @Inject(RolActivityLogService) private readonly activityLog: RolActivityLogService,
    @Inject(SrsRolService) private readonly roles: SrsRolService,
    @Inject(RolAccionRelService) private readonly rolePerms: RolAccionRelService,
    @Inject(RolAccionService) private readonly acciones: RolAccionService,
    @Inject(UsuarioSrsService) private readonly usuarios: UsuarioSrsService,
    @Inject(ContratistaService) private readonly dealers: ContratistaService,
  ) {}

  /**
   * Templates CRUD — ROL_ACCION 144, Admin Company (id_rol 2), or Admin General (id_rol 1).
   * `userHasRolAccion` already returns true for id_rol 1|2.
   */
  private async assertCanManage(ctx: SrsContext): Promise<void> {
    const ok = await this.usuarios.userHasRolAccion(ctx.idUsuario, ROL_ACCION_ROLE_TEMPLATES)
    if (!ok) throw new ForbiddenException('Forbidden')
  }

  /**
   * List templates for Roles Admin filter (42) or templates manage
   * (144 / Admin Company / Admin General via userHasRolAccion).
   */
  private async assertCanList(ctx: SrsContext): Promise<void> {
    const manage = await this.usuarios.userHasRolAccion(ctx.idUsuario, ROL_ACCION_ROLE_TEMPLATES)
    if (manage) return
    const view = await this.usuarios.userHasRolAccion(ctx.idUsuario, ROL_ACCION_ROLES_LIST)
    if (!view) throw new ForbiddenException('Forbidden')
  }

  private requireOwner(ctx: SrsContext): number {
    if (!ctx.idDealerProvider || ctx.idDealerProvider < 1) {
      throw new BadRequestException('Company not found')
    }
    return ctx.idDealerProvider
  }

  /**
   * Builds the same permission-visibility context legacy `RolesAdminService::loadPermissionsForRole`
   * uses (tipo + per-company enabled apps and checks + ROL_ACCION_COMPANY overrides), so a template shows the
   * exact same candidate permissions a role for this company/tipo would show.
   */
  private async loadRoleContext(owner: number, tipo: number) {
    const [ownerRow, enabledModules] = await Promise.all([
      this.dealers.findById(owner),
      this.dealers.enabledModules(owner),
    ])
    return {
      tipo,
      idCompanyFilter: owner,
      appValet: Number(ownerRow?.isDealerAppValet) === 1,
      moduloTV: Number(ownerRow?.hasModuleTv) === 1,
      enabledModules,
    }
  }

  private async writeLog(
    ctx: SrsContext,
    idRolTemplate: number,
    action: RolActivityLogAction,
    summary: string,
    detail?: Record<string, unknown> | null,
  ) {
    try {
      await this.activityLog.appendForTemplate({
        idRolTemplate,
        idAuthor: ctx.idUsuario,
        action,
        summary,
        detail: detail ?? null,
      })
    } catch (err) {
      // Never block the business op if logging fails (e.g. table not migrated yet).
      this.logger.warn(
        `ROL_ACTIVITY_LOG append failed (${action} template=${idRolTemplate}): ${(err as Error).message}`,
      )
    }
  }

  /**
   * Fila del historial en el propio rol (además de la del template), para que se vea en su Activity.
   * Mismo formato que escribe el PHP de payroll. Nunca bloquea la operación.
   */
  private async writeRoleLog(
    ctx: SrsContext,
    idRol: number,
    action: RolActivityLogAction,
    summary: string,
    detail?: Record<string, unknown> | null,
  ) {
    try {
      await this.activityLog.appendForRole({
        idRol,
        idAuthor: ctx.idUsuario,
        action,
        summary,
        detail: detail ?? null,
      })
    } catch (err) {
      this.logger.warn(
        `ROL_ACTIVITY_LOG append failed (${action} rol=${idRol}): ${(err as Error).message}`,
      )
    }
  }

  async list(ctx: SrsContext, query: RolTemplateQueryDto) {
    await this.assertCanList(ctx)
    const owner = this.requireOwner(ctx)
    const page = await this.templates.fetch({
      ...query,
      idCompaniaOwner: owner,
      page: query.page ?? 0,
      pageSize: query.pageSize ?? 25,
    })
    const ids = page.data.map((t) => t.id!).filter(Boolean)
    const childrenCounts = await Promise.all(
      ids.map(async (id) => [id, await this.roles.countByTemplate(id)] as const),
    )
    const permCounts = await Promise.all(
      ids.map(async (id) => [id, (await this.templatePerms.listAccionIds(id)).length] as const),
    )
    const childMap = new Map(childrenCounts)
    const permMap = new Map(permCounts)

    return {
      ...page,
      data: page.data.map((t) => ({
        ...t,
        cantRoles: childMap.get(t.id!) ?? 0,
        cantPerm: permMap.get(t.id!) ?? 0,
      })),
    }
  }

  async get(ctx: SrsContext, id: number) {
    await this.assertCanManage(ctx)
    const owner = this.requireOwner(ctx)
    const tpl = await this.templates.findOwned(id, owner)
    if (!tpl) throw new NotFoundException('Template not found')
    const cantRoles = await this.roles.countByTemplate(id)
    const cantPerm = (await this.templatePerms.listAccionIds(id)).length
    return { ...tpl, cantRoles, cantPerm }
  }

  async listActivity(ctx: SrsContext, id: number) {
    await this.assertCanManage(ctx)
    const owner = this.requireOwner(ctx)
    const tpl = await this.templates.findOwned(id, owner)
    if (!tpl) throw new NotFoundException('Template not found')
    const rows = await this.activityLog.listForTemplate(id, 200)
    const names = await this.usuarios.mapNombresByIds(rows.map((r) => r.idAuthor))
    return {
      idTemplate: id,
      results: rows.map((r) => ({
        id: r.id,
        action: r.action,
        summary: r.summary,
        detailJson: r.detailJson ?? null,
        idAuthor: r.idAuthor,
        authorNombre: names.get(r.idAuthor) ?? `#${r.idAuthor}`,
        createdAt: r.createdAt,
      })),
    }
  }

  @Transactional()
  async create(ctx: SrsContext, body: CreateRolTemplateDto) {
    await this.assertCanManage(ctx)
    const owner = this.requireOwner(ctx)
    const nombre = body.nombre.trim()
    if (!nombre) throw new BadRequestException('Name is required')
    const created = await this.templates.create({
      idCompaniaOwner: owner,
      tipo: body.tipo,
      nombre,
      ponderacion: body.ponderacion ?? null,
      estado: 1,
    })
    await this.writeLog(ctx, created.id!, RolActivityLogAction.CREATE, `Created template “${nombre}”`, {
      tipo: body.tipo,
      ponderacion: body.ponderacion ?? null,
    })
    return this.get(ctx, created.id!)
  }

  @Transactional()
  async update(ctx: SrsContext, id: number, body: UpdateRolTemplateDto) {
    await this.assertCanManage(ctx)
    const owner = this.requireOwner(ctx)
    const tpl = await this.templates.findOwned(id, owner)
    if (!tpl) throw new NotFoundException('Template not found')
    const { tipo: _ignore, ...rest } = body as UpdateRolTemplateDto & { tipo?: number }
    const before = {
      nombre: tpl.nombre,
      ponderacion: tpl.ponderacion ?? null,
      estado: tpl.estado,
    }
    const patch = {
      ...(rest.nombre !== undefined ? { nombre: rest.nombre.trim() } : {}),
      ...(rest.ponderacion !== undefined ? { ponderacion: rest.ponderacion } : {}),
      ...(rest.estado !== undefined ? { estado: rest.estado } : {}),
    }
    await this.templates.updateById(id, patch)

    let action: RolActivityLogAction = RolActivityLogAction.UPDATE
    let summary = `Updated template “${tpl.nombre}”`
    if (rest.estado !== undefined && rest.estado !== before.estado) {
      action =
        rest.estado === 1 ? RolActivityLogAction.ACTIVATE : RolActivityLogAction.INACTIVATE
      summary =
        rest.estado === 1
          ? `Activated template “${tpl.nombre}”`
          : `Set template “${tpl.nombre}” inactive`
    }
    await this.writeLog(ctx, id, action, summary, { before, after: { ...before, ...patch } })
    return this.get(ctx, id)
  }

  @Transactional()
  async remove(ctx: SrsContext, id: number) {
    await this.assertCanManage(ctx)
    const owner = this.requireOwner(ctx)
    const tpl = await this.templates.findOwned(id, owner)
    if (!tpl) throw new NotFoundException('Template not found')
    const children = await this.roles.countByTemplate(id)
    if (children > 0) {
      throw new BadRequestException(
        `Cannot delete this template: ${children} role(s) are still based on it. Delete those roles first.`,
      )
    }
    await this.writeLog(ctx, id, RolActivityLogAction.DELETE, `Deleted template “${tpl.nombre}”`, {
      nombre: tpl.nombre,
      tipo: tpl.tipo,
    })
    await this.templates.delete(id)
    return { id }
  }

  async listPermissions(ctx: SrsContext, id: number) {
    await this.assertCanManage(ctx)
    const owner = this.requireOwner(ctx)
    const tpl = await this.templates.findOwned(id, owner)
    if (!tpl) throw new NotFoundException('Template not found')
    const context = await this.loadRoleContext(owner, Number(tpl.tipo))
    const all = await this.acciones.listForRoleContext(context)
    const assigned = new Set(await this.templatePerms.listAccionIds(id))
    return {
      idTemplate: id,
      templateNombre: tpl.nombre,
      tipo: tpl.tipo,
      permissions: all.map((ra) => ({
        id: ra.id!,
        nombre: ra.nombreAccion,
        description: ra.description ?? null,
        assigned: assigned.has(ra.id!),
      })),
    }
  }

  @Transactional()
  async setPermissions(ctx: SrsContext, id: number, body: SetRolTemplatePermissionsDto) {
    await this.assertCanManage(ctx)
    const owner = this.requireOwner(ctx)
    const tpl = await this.templates.findOwned(id, owner)
    if (!tpl) throw new NotFoundException('Template not found')

    const rawIds = Array.from(
      new Set((body.idsRolAccion ?? []).map(Number).filter((n) => n > 0)),
    )
    const context = await this.loadRoleContext(owner, Number(tpl.tipo))
    const valid = await this.acciones.findValidIdsForRoleContext(rawIds, context)
    if (valid.length !== rawIds.length) {
      throw new BadRequestException(
        'One or more permissions are invalid for this template (not applicable to this company/type).',
      )
    }

    const beforeIds = await this.templatePerms.listAccionIds(id)
    // The screen doesn't show the permissions of a report the company has turned off, so it doesn't send them: the ones
    // the template already had stay, here and in its roles. They open nothing until the check is on again. What counts is
    // what the screen was showing (`idsShown`), not the checks of now: one can be turned on while it is open.
    const shown = body.idsShown ? new Set(body.idsShown.map(Number)) : null
    const hiddenIds = shown
      ? await this.acciones.findIdsWithModuleOff(beforeIds.filter((accion) => !shown.has(accion)), [])
      : await this.acciones.findIdsWithModuleOff(beforeIds, context.enabledModules)
    const finalIds = Array.from(new Set([...valid, ...hiddenIds]))
    await this.templatePerms.replaceForTemplate(id, finalIds)
    const syncedRoleIds = await this.rolePerms.replaceForTemplateChildren(id, finalIds)
    this.logger.log(
      `Template ${id}: permissions replaced (${finalIds.length}); synced ${syncedRoleIds.length} child role(s): [${syncedRoleIds.join(', ')}]`,
    )
    const diff = diffIds(beforeIds, finalIds)
    if (diff.addedIds.length || diff.removedIds.length) {
      const [permissionNames, roleNames] = await Promise.all([
        this.acciones.findNombresByIds([...diff.addedIds, ...diff.removedIds]),
        this.roles.findNombresByIds(syncedRoleIds),
      ])
      await this.writeLog(
        ctx,
        id,
        RolActivityLogAction.SET_PERMISSIONS,
        `Updated permissions on “${tpl.nombre}”`,
        {
          added: toNamed(diff.addedIds, permissionNames),
          removed: toNamed(diff.removedIds, permissionNames),
          syncedRoles: toNamed(syncedRoleIds, roleNames),
        },
      )
    }
    const listed = await this.listPermissions(ctx, id)
    return { ...listed, syncedRoleIds, syncedCount: syncedRoleIds.length }
  }

  async listRoles(ctx: SrsContext, id: number) {
    await this.assertCanManage(ctx)
    const owner = this.requireOwner(ctx)
    const tpl = await this.templates.findOwned(id, owner)
    if (!tpl) throw new NotFoundException('Template not found')
    const roles = await this.roles.findChildren(id)
    const counts = await this.rolePerms.countByRoleIds(roles.map((r) => r.idRol))
    return {
      idTemplate: id,
      results: roles.map((r) => ({
        id: r.idRol,
        nombre: r.nombre,
        tipo: r.tipo,
        estado: r.estado,
        idDealer: r.idDealer ?? null,
        dealerNombre: r.dealer?.razonSocial ?? null,
        cantPerm: counts.get(r.idRol) ?? 0,
      })),
    }
  }

  @Transactional()
  async createRoles(ctx: SrsContext, id: number, body: CreateRolesFromTemplateDto) {
    await this.assertCanManage(ctx)
    const owner = this.requireOwner(ctx)
    const tpl = await this.templates.findOwned(id, owner)
    if (!tpl) throw new NotFoundException('Template not found')

    const permissionIds = await this.templatePerms.listAccionIds(id)
    const ponderacion = tpl.ponderacion ?? null
    const ownerRow = await this.dealers.findById(owner)
    const idCompania =
      ownerRow?.idEmpresa && ownerRow.idEmpresa > 0 ? ownerRow.idEmpresa : owner

    if (Number(tpl.tipo) === 1) {
      if (await this.roles.hasInternalChild(id)) {
        throw new BadRequestException('An internal role based on this template already exists.')
      }
      // «<template> - <lo que escribió>» (vacío = el del template), único entre los internos del detailer
      // (Ignacio, 13/11); misma regla que PHP RolesAdminService::saveRole.
      const suffix = (body.suffix ?? '').trim()
      const nombre = suffix ? `${tpl.nombre} - ${suffix}`.slice(0, 64) : tpl.nombre
      if (await this.roles.existsInternalName(owner, nombre)) {
        throw new ConflictException('A role with this name already exists')
      }
      const created = await this.roles.create({
        idDepartment: null,
        idDealer: null,
        idCompania,
        idCompaniaOrigen: owner,
        idCompaniaOwner: owner,
        idTemplate: id,
        tipo: 1,
        nombre,
        ponderacion,
        estado: 1,
      } as Partial<Rol>)
      await this.rolePerms.replaceForRole(created.idRol, permissionIds)
      await this.writeLog(
        ctx,
        id,
        RolActivityLogAction.CREATE_ROLES,
        `Created internal role #${created.idRol} from “${tpl.nombre}”`,
        { createdIds: [created.idRol] },
      )
      await this.writeRoleLog(
        ctx,
        created.idRol,
        RolActivityLogAction.CREATE,
        `Created role “${created.nombre}” from template “${tpl.nombre}”`,
        { tipo: 1, idDealer: null, idTemplate: id },
      )
      return { idTemplate: id, createdIds: [created.idRol] }
    }

    const idDealers = Array.from(
      new Set((body.idDealers ?? []).map(Number).filter((n) => n > 0)),
    )
    if (!idDealers.length) {
      throw new BadRequestException('idDealers is required for external templates')
    }

    const existing = await this.roles.findExistingDealerIds(id, idDealers)
    if (existing.length) {
      throw new BadRequestException(
        `Role(s) already exist for this template and dealer(s): ${existing.join(', ')}`,
      )
    }

    const dealerRows = await this.dealers.findScopedByIds(idDealers, owner)
    if (dealerRows.length !== idDealers.length) {
      const found = new Set(dealerRows.map((d) => Number(d.id)))
      const missing = idDealers.filter((id) => !found.has(id))
      throw new BadRequestException(
        `One or more dealers are invalid or out of scope: ${missing.join(', ')}`,
      )
    }
    const scoped = dealerRows

    const createdIds: number[] = []
    for (const d of scoped) {
      const created = await this.roles.create({
        idDepartment: null,
        idDealer: d.id,
        idCompania: d.idEmpresa && d.idEmpresa > 0 ? d.idEmpresa : idCompania,
        idCompaniaOrigen: owner,
        idCompaniaOwner: owner,
        idTemplate: id,
        tipo: 2,
        nombre: `${tpl.nombre} - ${d.razonSocial}`.slice(0, 64),
        ponderacion,
        estado: 1,
      } as Partial<Rol>)
      await this.rolePerms.replaceForRole(created.idRol, permissionIds)
      createdIds.push(created.idRol)
      await this.writeRoleLog(
        ctx,
        created.idRol,
        RolActivityLogAction.CREATE,
        `Created role “${created.nombre}” from template “${tpl.nombre}”`,
        { tipo: 2, idDealer: d.id, idTemplate: id },
      )
    }
    await this.writeLog(
      ctx,
      id,
      RolActivityLogAction.CREATE_ROLES,
      `Created ${createdIds.length} external role(s) from “${tpl.nombre}”`,
      { createdIds, idDealers },
    )
    return { idTemplate: id, createdIds }
  }

  /**
   * Lo que cambia al asignar el template `id` al rol existente `idRol` (sin template).
   * Reglas de `createRoles` (un rol por dealer en los externos, nombre y ponderación del template),
   * salvo que un template interno acepta varios roles asignados. Pide 144 (templates) y 43 (editar roles).
   */
  private async buildAssignPlan(ctx: SrsContext, id: number, idRol: number) {
    await this.assertCanManage(ctx)
    const canEditRoles = await this.usuarios.userHasRolAccion(ctx.idUsuario, ROL_ACCION_ROLES_EDIT)
    if (!canEditRoles) throw new ForbiddenException('Forbidden')
    const owner = this.requireOwner(ctx)
    const tpl = await this.templates.findOwned(id, owner)
    if (!tpl) throw new NotFoundException('Template not found')
    const role = await this.roles.findOwnedStandalone(idRol, owner)
    if (!role) throw new NotFoundException('Role not found')
    if (Number(role.tipo) !== Number(tpl.tipo)) {
      throw new BadRequestException('Template type does not match the role type.')
    }

    let blocked: AssignTemplateBlocked | null = null
    let nombreAfter = tpl.nombre
    // Interno: al asignar, un template acepta varios roles (cada uno con su sucursal y departamento).
    // Al crear desde el template sigue habiendo uno solo (`createRoles`).
    if (Number(tpl.tipo) !== 1) {
      const idDealer = Number(role.idDealer ?? 0)
      if (idDealer < 1) {
        blocked = 'no_dealer'
      } else if ((await this.roles.findExistingDealerIds(id, [idDealer])).length) {
        blocked = 'dealer_taken'
      } else {
        const [dealer] = await this.dealers.findScopedByIds([idDealer], owner)
        if (!dealer) blocked = 'dealer_out_of_scope'
        else nombreAfter = `${tpl.nombre} - ${dealer.razonSocial}`.slice(0, 64)
      }
    }

    const [beforeIds, afterIds] = await Promise.all([
      this.rolePerms.listAccionIds(idRol),
      this.templatePerms.listAccionIds(id),
    ])
    const diff = diffIds(beforeIds, afterIds)
    const changedIds = [...diff.addedIds, ...diff.removedIds]
    const names = changedIds.length
      ? await this.acciones.findNombresByIds(changedIds)
      : new Map<number, string>()

    return {
      tpl,
      role,
      afterIds,
      blocked,
      nombreBefore: role.nombre,
      nombreAfter,
      ponderacionBefore: role.ponderacion ?? null,
      ponderacionAfter: tpl.ponderacion ?? null,
      added: toNamed(diff.addedIds, names),
      removed: toNamed(diff.removedIds, names),
    }
  }

  async assignPreview(ctx: SrsContext, id: number, idRol: number) {
    const plan = await this.buildAssignPlan(ctx, id, idRol)
    return {
      idTemplate: id,
      templateNombre: plan.tpl.nombre,
      idRol,
      nombreBefore: plan.nombreBefore,
      nombreAfter: plan.blocked ? null : plan.nombreAfter,
      ponderacionBefore: plan.ponderacionBefore,
      ponderacionAfter: plan.ponderacionAfter,
      added: plan.added,
      removed: plan.removed,
      blocked: plan.blocked,
    }
  }

  @Transactional()
  async assignToRole(ctx: SrsContext, id: number, idRol: number, body: AssignTemplateToRoleDto = {}) {
    const plan = await this.buildAssignPlan(ctx, id, idRol)
    // El preview pudo quedar viejo: el control se repite al confirmar.
    if (plan.blocked) throw new BadRequestException(ASSIGN_BLOCKED_MESSAGES[plan.blocked])

    // Interno: «<template> - <lo que escribió>», obligatorio y sin repetir entre los internos del detailer
    // (Ignacio, 13/11; misma regla que PHP RolesAdminService::saveRole).
    if (Number(plan.tpl.tipo) === 1) {
      const suffix = (body.suffix ?? '').trim()
      if (!suffix) throw new BadRequestException('Name is required')
      plan.nombreAfter = `${plan.tpl.nombre} - ${suffix}`.slice(0, 64)
      if (await this.roles.existsInternalName(this.requireOwner(ctx), plan.nombreAfter, idRol)) {
        throw new ConflictException('A role with this name already exists')
      }
    }

    await this.roles.assignTemplate(idRol, {
      idTemplate: id,
      nombre: plan.nombreAfter,
      ponderacion: plan.ponderacionAfter,
    })
    await this.rolePerms.replaceForRole(idRol, plan.afterIds)

    const parts = [`Assigned template “${plan.tpl.nombre}”`]
    const before: Record<string, unknown> = {}
    const after: Record<string, unknown> = {}
    if (plan.nombreBefore !== plan.nombreAfter) {
      parts.push(`name “${plan.nombreBefore}” → “${plan.nombreAfter}”`)
      before.nombre = plan.nombreBefore
      after.nombre = plan.nombreAfter
    }
    if (plan.ponderacionBefore !== plan.ponderacionAfter) {
      parts.push(
        `access level ${plan.ponderacionBefore ?? '—'} → ${plan.ponderacionAfter ?? '—'}`,
      )
      before.ponderacion = plan.ponderacionBefore
      after.ponderacion = plan.ponderacionAfter
    }
    await this.writeRoleLog(ctx, idRol, RolActivityLogAction.ASSIGN_TEMPLATE, parts.join('; '), {
      idTemplate: id,
      templateNombre: plan.tpl.nombre,
      added: plan.added,
      removed: plan.removed,
      before,
      after,
    })
    await this.writeLog(
      ctx,
      id,
      RolActivityLogAction.ASSIGN_TEMPLATE,
      `Assigned role “${plan.nombreBefore}” (#${idRol}) to template “${plan.tpl.nombre}”`,
      { idRol, nombreBefore: plan.nombreBefore, nombreAfter: plan.nombreAfter },
    )
    return { idTemplate: id, idRol }
  }

  @Transactional()
  async deleteRole(ctx: SrsContext, idTemplate: number, idRol: number) {
    await this.assertCanManage(ctx)
    const owner = this.requireOwner(ctx)
    const tpl = await this.templates.findOwned(idTemplate, owner)
    if (!tpl) throw new NotFoundException('Template not found')
    const child = await this.roles.findOwnedChild(idTemplate, idRol, owner)
    if (!child) throw new NotFoundException('Role not found for this template')

    // Solo bloquean los usuarios activos (D3 del plan, Ignacio 14/10/2026). Eliminar no borra nada:
    // el rol pasa a estado eliminado y conserva permisos, servicios, historial y asignaciones.
    const userCount = await this.usuarios.countActiveAssignedToRole(idRol)
    if (userCount > 0) {
      throw new BadRequestException(
        `Cannot delete this role: it is still assigned to ${userCount} user(s).`,
      )
    }

    await this.roles.updateEstado(idRol, ROL_ESTADO_ELIMINADO)
    await this.writeRoleLog(ctx, idRol, RolActivityLogAction.DELETE, `Deleted role “${child.nombre}”`, {
      nombre: child.nombre,
      tipo: child.tipo,
    })
    await this.writeLog(
      ctx,
      idTemplate,
      RolActivityLogAction.DELETE_ROLE,
      `Deleted role “${child.nombre}” (#${idRol}) from template “${tpl.nombre}”`,
      { idRol, rolNombre: child.nombre },
    )
    return { id: idRol }
  }

  @Transactional()
  async setRoleEstado(ctx: SrsContext, idTemplate: number, idRol: number, estado: number) {
    await this.assertCanManage(ctx)
    if (estado !== 0 && estado !== 1) throw new BadRequestException('Invalid estado')
    const owner = this.requireOwner(ctx)
    const tpl = await this.templates.findOwned(idTemplate, owner)
    if (!tpl) throw new NotFoundException('Template not found')
    const child = await this.roles.findOwnedChild(idTemplate, idRol, owner)
    if (!child) throw new NotFoundException('Role not found for this template')
    const prev = Number(child.estado)
    await this.roles.updateEstado(idRol, estado)
    if (prev !== estado) {
      await this.writeRoleLog(
        ctx,
        idRol,
        estado === 1 ? RolActivityLogAction.ACTIVATE : RolActivityLogAction.INACTIVATE,
        estado === 1 ? `Activated role “${child.nombre}”` : `Set role “${child.nombre}” inactive`,
        { before: { estado: prev }, after: { estado } },
      )
    }
    await this.writeLog(
      ctx,
      idTemplate,
      RolActivityLogAction.SET_ROLE_ESTADO,
      estado === 1
        ? `Activated role “${child.nombre}” (#${idRol})`
        : `Set role “${child.nombre}” (#${idRol}) inactive`,
      { idRol, estado },
    )
    return { id: idRol, estado }
  }
}
