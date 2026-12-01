/**
 * Ningún campo suelto sobre el fondo (regla `.cursor/rules/filtros-dentro-de-una-tarjeta.mdc`): todo buscador, combo o
 * campo del contenido va dentro de una tarjeta (el `FilterPanel`, la barra de la tabla común o la `Card` de un form).
 * Recorre todas las pantallas del menú lateral, en compu y en celular, y falla con la lista de los campos sueltos.
 *
 * 29/11/2026: en Reconciliations, el buscador, el filtro de WO y «Select all shown» de «Open invoices» quedaron sueltos
 * sobre el gris; Ignacio ya lo había marcado en otras pantallas y ninguna prueba lo veía.
 */
import { expect, test, type Page } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, login, pickDealerAndRange } from './helpers'

/** Pantallas de a un dealer: sin dealer muestran solo el aviso, así que se elige uno para que aparezcan sus campos. */
const ONE_DEALER: Record<string, [string, string, string]> = {
  '/billing/wo-to-be-billed': ['Tesla Orange Park Mall Pop-Up', '11/10/2026', '11/10/2026'],
  '/billing/reconciliations': ['Tesla Orange Park Mall Pop-Up', '06/01/2026', '11/30/2026'],
}

/** Los campos visibles del contenido que no tienen una tarjeta alrededor (texto para el mensaje del error). */
async function looseFields(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const probe = document.createElement('div')
    probe.className = 'bg-card'
    document.body.append(probe)
    const cardBg = getComputedStyle(probe).backgroundColor
    probe.remove()
    const main = document.querySelector('main')
    if (!main) return ['sin <main>']
    const fields = main.querySelectorAll<HTMLElement>(
      'input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, [role=combobox], select',
    )
    const out: string[] = []
    for (const f of fields) {
      if (f.offsetParent === null || f.closest('table, [role=dialog], [data-slot=popover-content]')) continue
      const r = f.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      let inCard = false
      for (let el = f.parentElement; el && el !== main.parentElement; el = el.parentElement) {
        const s = getComputedStyle(el)
        const box = el.getBoundingClientRect()
        const bordered = ['Top', 'Right', 'Bottom', 'Left'].some((side) => parseFloat(s.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0)
        if (s.backgroundColor === cardBg && bordered && box.width >= r.width + 8 && box.height >= r.height + 8) {
          inCard = true
          break
        }
      }
      if (!inCard) out.push(f.getAttribute('aria-label') || f.getAttribute('placeholder') || f.id || f.tagName)
    }
    return [...new Set(out)]
  })
}

test('el detector ve un campo suelto y acepta uno dentro de una tarjeta', async ({ page }) => {
  // Sin servidor: el detector solo, contra una página armada con las mismas clases del sistema.
  await page.setContent(`
    <style>.bg-card{background:rgb(255,255,255)} body{background:rgb(245,246,248)}</style>
    <main>
      <input aria-label="suelto" style="width:200px;height:32px;border:1px solid #ccc;background:#fff">
      <div class="bg-card" style="border:1px solid #ddd;padding:12px">
        <input aria-label="en tarjeta" style="width:200px;height:32px;border:1px solid #ccc;background:#fff">
      </div>
    </main>`)
  expect(await looseFields(page)).toEqual(['suelto'])
})

test.describe('Ningún campo suelto sobre el fondo', () => {
  test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)

  test('todas las pantallas del menú', async ({ page }) => {
    test.setTimeout(600_000)
    await login(page)
    await page.goto('/')
    await expect(page.locator('main')).toBeVisible()
    // Las rutas salen del menú lateral (incluidos los submenús, que están en el DOM aunque estén plegados).
    const paths = await page.evaluate(() =>
      [...new Set([...document.querySelectorAll<HTMLAnchorElement>('aside a[href^="/"], nav a[href^="/"]')].map((a) => a.pathname))].filter(
        (p) => p !== '/components',
      ),
    )
    expect(paths.length).toBeGreaterThan(5)
    const problems: string[] = []
    for (const path of paths) {
      await page.goto(path)
      await expect(page.locator('main')).toBeVisible()
      await expect(page.getByTestId('content-skeleton')).toHaveCount(0, { timeout: 60_000 })
      const one = ONE_DEALER[path]
      if (one) await pickDealerAndRange(page, ...one)
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {})
      await page.waitForTimeout(500)
      const loose = await looseFields(page)
      if (loose.length) problems.push(`${path}: ${loose.join(' | ')}`)
    }
    expect(problems, `campos sueltos, fuera de una tarjeta:\n${problems.join('\n')}`).toEqual([])
  })
})
