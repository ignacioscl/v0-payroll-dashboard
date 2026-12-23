/**
 * Checks por empresa (plans/plan-checks-expenses-tint, T8/T9, y uno por reporte de cierre desde
 * plans/plan-closing-check-por-reporte): el guard, el control del servicio, que las claves sean las mismas en PHP y que
 * todo controller de `/srs/expenses` lo tenga. Sin base: el repositorio es un doble.
 */
import { existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { ExecutionContext, ForbiddenException } from '@nestjs/common'
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { Reflector } from '@nestjs/core'

import { SrsContext } from 'src/srs/auth/srs-auth-context.service'
import { COMPANY_MODULE_COLUMN, CompanyModule, ContratistaService } from '../service/contratista.service'
import { COMPANY_MODULE_KEY, CompanyModuleGuard, RequireCompanyModule } from './company-module.guard'

const AUTO_WAX = 79 // los cuatro
const GC = 188 // Expenses y Monthly Closing
const MOOI = 749 // ninguno

const row = (id: number, ...on: string[]) => ({
  id,
  ...Object.fromEntries(Object.values(COMPANY_MODULE_COLUMN).map((column) => [column, on.includes(column) ? 1 : 0])),
})
const companies: Record<number, ReturnType<typeof row>> = {
  [AUTO_WAX]: row(AUTO_WAX, 'hasExpenses', 'hasMonthlyClosing', 'hasTintClosing', 'hasOpenInvoices'),
  [GC]: row(GC, 'hasExpenses', 'hasMonthlyClosing'),
  [MOOI]: row(MOOI),
}

function service(): ContratistaService {
  const repository = {
    findOne: async ({ where: { id } }: { where: { id: number } }) => companies[id] ?? null,
  }
  return new ContratistaService(repository as any)
}

const ctx = (idDealerProvider: number): SrsContext => ({
  idUsuario: 1,
  idUsuarioRolrel: null,
  idRol: 2,
  idDealerProvider,
  isUserDealer: false,
  isActive: true,
})

@RequireCompanyModule('expenses')
class ExpensesOnlyController {
  handler() {
    return undefined
  }
}

class FreeController {
  handler() {
    return undefined
  }
}

function executionContext(controller: new () => any, srsContext?: SrsContext): ExecutionContext {
  return {
    getHandler: () => controller.prototype.handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ srsContext }) }),
  } as unknown as ExecutionContext
}

describe('ContratistaService — check de módulo de la empresa', () => {
  it('lee cada check de su columna', async () => {
    const s = service()
    expect(await s.hasCompanyModule(AUTO_WAX, 'expenses')).toBe(true)
    expect(await s.hasCompanyModule(GC, 'expenses')).toBe(true)
    expect(await s.hasCompanyModule(MOOI, 'expenses')).toBe(false)
    expect(await s.hasCompanyModule(999999, 'expenses')).toBe(false)
  })

  it('enabledModules: solo los prendidos; ninguno si la empresa no tiene o no existe', async () => {
    const s = service()
    expect(await s.enabledModules(AUTO_WAX)).toEqual(['expenses', 'monthlyClosing', 'tintClosing', 'openInvoices'])
    expect(await s.enabledModules(GC)).toEqual(['expenses', 'monthlyClosing'])
    expect(await s.enabledModules(MOOI)).toEqual([])
    expect(await s.enabledModules(999999)).toEqual([])
  })

  it.each(['monthlyClosing', 'tintClosing', 'openInvoices'] as CompanyModule[])(
    'con solo el check de %s, los otros dos dan 403',
    async (only) => {
      const s = new ContratistaService({ findOne: async () => row(GC, COMPANY_MODULE_COLUMN[only]) } as any)
      for (const module of ['monthlyClosing', 'tintClosing', 'openInvoices'] as CompanyModule[]) {
        const result = s.assertCompanyModule(ctx(GC), module)
        if (module === only) await expect(result).resolves.toBeUndefined()
        else await expect(result).rejects.toBeInstanceOf(ForbiddenException)
      }
    },
  )

  // El legacy es otro repo: en un checkout sin él (la imagen de Docker) no hay con qué comparar.
  const pojo = join(__dirname, '..', '..', '..', '..', '..', '..', 'public', 'php', 'pojos', 'Contratista.php')
  const itIfLegacy = existsSync(pojo) ? it : it.skip
  itIfLegacy('las claves son las mismas que las de Contratista::getEnabledModules() en PHP', () => {
    const body = readFileSync(pojo, 'utf8').split('private function getModules(): array {')[1].split('];')[0]
    const keys = [...body.matchAll(/'(\w+)'\s*=>/g)].map((m) => m[1])
    expect(keys.sort()).toEqual(Object.keys(COMPANY_MODULE_COLUMN).sort())
  })

  it('assertCompanyModule: 403 sin el check', async () => {
    const s = service()
    await expect(s.assertCompanyModule(ctx(GC), 'expenses')).resolves.toBeUndefined()
    await expect(s.assertCompanyModule(ctx(GC), 'tintClosing')).rejects.toBeInstanceOf(ForbiddenException)
    await expect(s.assertCompanyModule(ctx(MOOI), 'expenses')).rejects.toBeInstanceOf(ForbiddenException)
  })
})

describe('CompanyModuleGuard', () => {
  const guard = new CompanyModuleGuard(new Reflector(), service())

  it('empresa con el check: pasa', async () => {
    await expect(guard.canActivate(executionContext(ExpensesOnlyController, ctx(AUTO_WAX)))).resolves.toBe(true)
  })

  it('empresa sin el check: 403, haya o no permiso', async () => {
    await expect(guard.canActivate(executionContext(ExpensesOnlyController, ctx(MOOI)))).rejects.toBeInstanceOf(
      ForbiddenException,
    )
  })

  it('sin srsContext: no pasa', async () => {
    await expect(guard.canActivate(executionContext(ExpensesOnlyController))).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('un controller sin @RequireCompanyModule no se toca', async () => {
    await expect(guard.canActivate(executionContext(FreeController, ctx(MOOI)))).resolves.toBe(true)
  })
})

/** Todos los `*.controller.ts` de src, para que un controller nuevo de Expenses sin el guard haga fallar este test. */
function controllerFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.controller.ts'))
    .map((f) => join(dir, f))
}

describe('Todo controller de /srs/expenses tiene el check «Expenses»', () => {
  const root = join(__dirname, '..', '..', '..')
  const expenseControllers: { name: string; ctrl: any }[] = []
  for (const file of controllerFiles(root)) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require(file)
    for (const exported of Object.values(mod)) {
      if (typeof exported !== 'function') continue
      const path = Reflect.getMetadata(PATH_METADATA, exported)
      if (typeof path === 'string' && /^\/?srs\/expenses(\/|$)/.test(path)) {
        expenseControllers.push({ name: (exported as any).name, ctrl: exported })
      }
    }
  }

  it('encuentra los seis de hoy', () => {
    expect(expenseControllers.map((c) => c.name).sort()).toEqual([
      'ExpenseCatalogAdminController',
      'ExpenseCatalogController',
      'ExpenseController',
      'ExpenseReportController',
      'RecurringExpenseController',
      // «Past periods» de una regla (tema 1 de plan-reunion-juan-18-11).
      'RecurringPastPeriodsController',
    ])
  })

  // El login lo pide el guard global (SrsJwtGuard como APP_GUARD): el controlador solo suma CompanyModuleGuard.
  it.each(expenseControllers.map((c) => [c.name, c.ctrl]))('%s: CompanyModuleGuard + expenses (login por el guard global)', (_, ctrl) => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, ctrl) as unknown[]
    expect(guards).toEqual([CompanyModuleGuard])
    expect(Reflect.getMetadata(COMPANY_MODULE_KEY, ctrl)).toBe('expenses')
  })
})
