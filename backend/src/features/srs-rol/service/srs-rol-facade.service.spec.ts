import { SrsRolFacadeService } from './srs-rol-facade.service'

describe('SrsRolFacadeService', () => {
  it('logs the full permission diff after adding a permission', async () => {
    const roles = {
      findById: jest.fn().mockResolvedValue({
        idRol: 10,
        nombre: 'Standalone',
        idCompaniaOwner: 5,
        idTemplate: null,
      }),
    }
    const rolePerms = {
      listAccionIds: jest.fn().mockResolvedValueOnce([1]).mockResolvedValueOnce([1, 2]),
      replaceForRole: jest.fn().mockResolvedValue(undefined),
    }
    const acciones = {
      findActionsByIds: jest.fn().mockResolvedValue([{ id: 2, idsActionConstraints: null }]),
      findNombresByIds: jest.fn().mockResolvedValue(new Map([[2, 'Permission 2']])),
      findIdsWithModuleOff: jest.fn().mockResolvedValue([]),
    }
    const activityLog = { appendForRole: jest.fn().mockResolvedValue(undefined) }
    const usuarios = { userHasRolAccion: jest.fn().mockResolvedValue(true) }
    const service = new SrsRolFacadeService(
      roles as any,
      rolePerms as any,
      acciones as any,
      usuarios as any,
      activityLog as any,
      { enabledModules: jest.fn().mockResolvedValue([]) } as any,
    )

    await service.setPermissions(
      { idUsuario: 7, idDealerProvider: 5 } as any,
      10,
      { idsRolAccion: [2], checked: true },
    )

    expect(rolePerms.replaceForRole).toHaveBeenCalledWith(10, [1, 2])
    expect(activityLog.appendForRole).toHaveBeenCalledWith(
      expect.objectContaining({
        idRol: 10,
        idAuthor: 7,
        detail: { added: [{ id: 2, nombre: 'Permission 2' }], removed: [], syncedRoles: [] },
      }),
    )
  })
  // plans/plan-closing-check-por-reporte: a screen left open while the check was turned off.
  describe('a permission whose company check is off', () => {
    function build(beforeIds: number[]) {
      const roles = { findById: jest.fn().mockResolvedValue({ idRol: 10, nombre: 'Standalone', idCompaniaOwner: 5, idTemplate: null }) }
      const rolePerms = {
        listAccionIds: jest.fn().mockResolvedValue(beforeIds),
        replaceForRole: jest.fn().mockResolvedValue(undefined),
      }
      const acciones = {
        findActionsByIds: jest.fn(async (ids: number[]) => ids.map((id) => ({ id, idsActionConstraints: null }))),
        findNombresByIds: jest.fn().mockResolvedValue(new Map()),
        findIdsWithModuleOff: jest.fn(async (ids: number[]) => ids.filter((id) => id === 152)),
      }
      const contratistas = { enabledModules: jest.fn().mockResolvedValue(['monthlyClosing']) }
      const service = new SrsRolFacadeService(
        roles as any,
        rolePerms as any,
        acciones as any,
        { userHasRolAccion: jest.fn().mockResolvedValue(true) } as any,
        { appendForRole: jest.fn().mockResolvedValue(undefined) } as any,
        contratistas as any,
      )
      return { service, rolePerms, acciones, contratistas }
    }
    const ctx = { idUsuario: 7, idDealerProvider: 5 } as any

    it('checking it is a 400 and saves nothing, even along with one that is on', async () => {
      const { service, rolePerms, acciones, contratistas } = build([1])
      await expect(service.setPermissions(ctx, 10, { idsRolAccion: [151, 152], checked: true })).rejects.toThrow(/turned off/)
      expect(contratistas.enabledModules).toHaveBeenCalledWith(5)
      expect(acciones.findIdsWithModuleOff).toHaveBeenCalledWith([151, 152], ['monthlyClosing'])
      expect(rolePerms.replaceForRole).not.toHaveBeenCalled()
    })

    it('unchecking it is allowed', async () => {
      const { service, rolePerms } = build([1, 152])
      await service.setPermissions(ctx, 10, { idsRolAccion: [152], checked: false })
      expect(rolePerms.replaceForRole).toHaveBeenCalledWith(10, [1])
    })

    it('checking another one keeps it', async () => {
      const { service, rolePerms } = build([1, 152])
      await service.setPermissions(ctx, 10, { idsRolAccion: [2], checked: true })
      expect(rolePerms.replaceForRole).toHaveBeenCalledWith(10, [1, 152, 2])
    })
  })
})
