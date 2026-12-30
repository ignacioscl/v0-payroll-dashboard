/**
 * Work Orders no usa la empresa del contexto general (plans/plan-wo-v0-e0-preparacion, D7): la suya sale del token y la
 * devuelve `WorkOrdersAccessService.assertScreenAccess`. Sus rutas llevan `@OwnCompanyScope()`, con el que el guard deja
 * pasar un contexto sin empresa: si algún archivo de Work Orders leyera `idDealerProvider` del contexto, consultaría con 0
 * o con la empresa del encabezado.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { OWN_COMPANY_SCOPE_KEY } from '../../commons/decorator/own-company-scope.decorator'
import { WorkOrdersLookupController } from './controller/work-orders-lookup.controller'

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name)
    if (e.isDirectory()) return sources(full)
    return e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') ? [full] : []
  })
}

describe('Work Orders: la empresa sale de su puerta, no del contexto', () => {
  it('ningún archivo de Work Orders lee idDealerProvider del contexto', () => {
    // Sin los comentarios, que sí lo nombran para decir que no se usa.
    const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    const offenders = sources(__dirname).filter((f) => /\.idDealerProvider\b/.test(code(f).replace(/idDealerProvider:\s*session\.idCompany/g, '')))
    expect(offenders).toEqual([])
  })

  it('el controlador lleva @OwnCompanyScope()', () => {
    expect(Reflect.getMetadata(OWN_COMPANY_SCOPE_KEY, WorkOrdersLookupController)).toBe(true)
  })
})
