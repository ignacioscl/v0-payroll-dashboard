/**
 * Work Orders no usa la empresa del contexto general (plans/plan-wo-v0-e0-preparacion, D7): la suya sale del token y la
 * devuelve `WorkOrdersAccessService.assertScreenAccess`. Sus rutas llevan `@OwnCompanyScope()`, con el que el guard deja
 * pasar un contexto sin empresa: si algún archivo de Work Orders leyera `idDealerProvider` del contexto, consultaría con 0
 * o con la empresa del encabezado.
 *
 * Desde la etapa 1 (plans/plan-wo-v0-e1-lista, C8) mira **todos** los controllers de la carpeta, que cada método de un
 * service de pantalla pase por la puerta, y que el núcleo de la lista no importe nada de la puerta.
 */
import 'reflect-metadata'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { PATH_METADATA } from '@nestjs/common/constants'

import { OWN_COMPANY_SCOPE_KEY } from '../../commons/decorator/own-company-scope.decorator'

/** El código de la carpeta: sin las pruebas (`.spec.ts`, y la que escribe y no corre sola, `-spec.ts`; ninguna entra en el build). */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name)
    if (e.isDirectory()) return sources(full)
    return e.name.endsWith('.ts') && !e.name.endsWith('spec.ts') ? [full] : []
  })
}

/** Sin los comentarios, que nombran lo que no se usa para decir que no se usa. */
const code = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const name = (file: string) => relative(__dirname, file)
const imports = (file: string) => [...code(file).matchAll(/from\s+'([^']+)'/g)].map((m) => m[1])

const controllerFiles = sources(__dirname).filter((f) => f.endsWith('.controller.ts'))

/** Las clases con `@Controller` que exporta cada archivo `*.controller.ts` de la carpeta. */
function controllerClasses(): Array<{ file: string; cls: new (...args: never[]) => unknown }> {
  return controllerFiles.flatMap((file) =>
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    Object.values(require(file) as Record<string, unknown>)
      .filter((v): v is new (...args: never[]) => unknown => typeof v === 'function' && Reflect.hasMetadata(PATH_METADATA, v))
      .map((cls) => ({ file: name(file), cls })),
  )
}

describe('Work Orders: la empresa sale de su puerta, no del contexto', () => {
  it('ningún archivo de Work Orders lee idDealerProvider del contexto', () => {
    const offenders = sources(__dirname).filter((f) => /\.idDealerProvider\b/.test(code(f).replace(/idDealerProvider:\s*session\.idCompany/g, '')))
    expect(offenders.map(name)).toEqual([])
  })

  it('todos los controllers de la carpeta llevan @OwnCompanyScope() y cuelgan de /srs/work-orders', () => {
    const found = controllerClasses()
    // Los dos de hoy; uno nuevo entra solo por estar en la carpeta.
    expect(found.map((c) => c.cls.name).sort()).toEqual(expect.arrayContaining(['WorkOrdersListController', 'WorkOrdersLookupController']))
    expect(found.length).toBeGreaterThanOrEqual(controllerFiles.length)
    for (const { file, cls } of found) {
      expect({ file, ownCompanyScope: Reflect.getMetadata(OWN_COMPANY_SCOPE_KEY, cls) }).toEqual({ file, ownCompanyScope: true })
      expect({ file, path: Reflect.getMetadata(PATH_METADATA, cls) }).toEqual({ file, path: '/srs/work-orders' })
    }
  })

  it('ningún archivo `*.controller.ts` queda sin una clase con @Controller (no se escapa del control de arriba)', () => {
    const withClass = new Set(controllerClasses().map((c) => c.file))
    expect(controllerFiles.map(name).filter((f) => !withClass.has(f))).toEqual([])
  })

  it('un controller no consulta la base ni llama al núcleo: pasa por un service, que es quien abre la puerta', () => {
    for (const file of controllerFiles) {
      const bad = imports(file).filter((i) => /\.core$|typeorm|srs\.datasource|-sql$|-viewer$/.test(i))
      expect({ file: name(file), bad }).toEqual({ file: name(file), bad: [] })
    }
  })

  it('cada método público de un service de pantalla empieza por la puerta', () => {
    const services = sources(__dirname).filter((f) => f.endsWith('.service.ts') && !f.endsWith('work-orders-access.service.ts'))
    expect(services.length).toBeGreaterThan(0)
    for (const file of services) {
      const src = code(file)
      // Métodos `async nombre(ctx: SrsContext, …)` de la clase: los que recibe el controller.
      // (la firma en un renglón y, abajo, la primera sentencia).
      const methods = [...src.matchAll(/\n  async (\w+)\(ctx: SrsContext[^\n]*\{\n([^\n]*)/g)]
      expect({ file: name(file), methods: methods.length > 0 }).toEqual({ file: name(file), methods: true })
      for (const [, method, firstStatement] of methods) {
        const opensDoor = /this\.access\.assertScreenAccess\(ctx\)|this\.open\(ctx\)/.test(firstStatement)
        expect({ file: name(file), method, opensDoor }).toEqual({ file: name(file), method, opensDoor: true })
      }
      // Y si delega en un método propio (`open`), ese es el que llama a la puerta.
      if (/this\.open\(ctx\)/.test(src)) {
        const open = /private async open\(ctx: SrsContext\)[^\n]*\{\n([^\n]*)/.exec(src)
        expect({ file: name(file), openCallsDoor: open?.[1].includes('this.access.assertScreenAccess(ctx)') }).toEqual({
          file: name(file),
          openCallsDoor: true,
        })
      }
    }
  })

  it('el núcleo de la lista no importa nada de la puerta ni del pedido HTTP', () => {
    // El núcleo y todo lo que arma la consulta: reciben quién mira y el filtro, nada más.
    const core = [
      'service/work-orders-list.core.ts',
      'work-orders-list-sql.ts',
      'work-orders-list-row.ts',
      'work-orders-viewer.ts',
      'work-orders-promise.ts',
      'work-orders-time.ts',
      'work-orders-view-by-dealer.ts',
    ]
    const door = /work-orders-access|work-orders-list\.service|\.controller|\/dto\/|srs-permission|srs-jwt|@nestjs\/common\/|express/
    for (const file of core) {
      const full = join(__dirname, file)
      const bad = imports(full).filter((i) => door.test(i))
      expect({ file, bad }).toEqual({ file, bad: [] })
      // Ni el contexto de la sesión como valor, ni excepciones HTTP: eso es de la puerta.
      expect({ file, http: /Exception\b|@Req\(|request\.srsContext/.test(code(full)) }).toEqual({ file, http: false })
    }
  })

  it('el núcleo de las demás lecturas tampoco importa la puerta ni el pedido HTTP', () => {
    // Detalle, historial, archivos, contactos y avisos (plans/plan-wo-v0-e1-lista, T3). Acá sí hay una excepción HTTP: el
    // 403 de una WO que el usuario no ve lo tira `assertWoReadable`, que es parte del núcleo (lo prueba la integración
    // de alcance con usuarios reales no administradores).
    const core = ['service/work-orders-read.core.ts', 'work-orders-read-sql.ts', 'work-orders-readable.ts', 'work-orders-age.ts', 'work-orders-access-log.ts']
    const door = /work-orders-access\.service|work-orders-open|\.service$|\.controller|\/dto\/|srs-permission|srs-jwt|express/
    for (const file of core) {
      const full = join(__dirname, file)
      const bad = imports(full).filter((i) => door.test(i))
      expect({ file, bad }).toEqual({ file, bad: [] })
      expect({ file, http: /@Req\(|request\.srsContext|SrsContext\b/.test(code(full)) }).toEqual({ file, http: false })
    }
  })

  it('una sola escritura en toda la carpeta: el registro de acceso (plan §17 G1); lo demás solo lee', () => {
    const writes = sources(__dirname).filter((f) => /\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|REPLACE\s+INTO)\b/i.test(code(f)))
    expect(writes.map(name)).toEqual(['work-orders-access-log.ts'])
  })

  it('«hoy» y «ahora» llegan por parámetro: ninguna consulta usa el reloj de la base (D-E)', () => {
    const offenders = sources(__dirname).filter((f) => /\b(CURDATE\(\)|CURRENT_DATE|NOW\(\)|CURRENT_TIMESTAMP|SYSDATE\(\))/i.test(code(f)))
    expect(offenders.map(name)).toEqual([])
  })
})
