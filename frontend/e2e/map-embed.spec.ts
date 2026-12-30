/**
 * El mapa incrustado de Google carga con los encabezados de producción (plans/plan-wo-v0-e0-preparacion, T8 y D12).
 *
 * Corre contra **el build de PRO** (`E2E_BUILD_URL`, que Ignacio levanta en otra dirección, al mismo tiempo que el
 * servidor de desarrollo): en desarrollo la política de seguridad es más abierta y no dice si en PROD carga. Se prueba en
 * la página de ingreso, sin sesión: los encabezados son los mismos para todas las páginas (`next.config.mjs`, `/(.*)`),
 * y así un problema de ingreso no se confunde con «el mapa no carga».
 *
 * Inserta el mismo marco que arma `MapEmbed` (`components/shared/map-embed.tsx`) y comprueba que terminó de cargar la
 * dirección de Google y que el navegador no bloqueó nada.
 */
import { expect, test } from '@playwright/test'

import { mapEmbedUrl } from '../lib/maps/map-embed-url'
import { E2E_BUILD_URL, E2E_MISSING_BUILD_REASON } from './helpers'

test.skip(!E2E_BUILD_URL, E2E_MISSING_BUILD_REASON)

// Un punto cualquiera con calles y edificios (Miami).
const LAT = 25.7617
const LNG = -80.1918

test('el mapa de Google carga dentro de un marco con la política de seguridad del build', async ({ page }) => {
  const blocked: string[] = []
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) blocked.push(m.text())
  })

  const response = await page.goto(`${E2E_BUILD_URL}/login`)
  // Es el build y no el servidor de desarrollo: la política de producción no lleva 'unsafe-eval', y permite el marco.
  const csp = response?.headers()['content-security-policy'] ?? ''
  expect(csp, 'E2E_BUILD_URL must serve the production build, not the dev server').not.toContain("'unsafe-eval'")
  expect(csp).toContain('frame-src https://www.google.com')

  const src = mapEmbedUrl(LAT, LNG)
  expect(src).not.toBeNull()
  const loaded = page.waitForResponse((r) => r.url().startsWith('https://www.google.com/maps') && r.request().resourceType() === 'document', {
    timeout: 60_000,
  })
  await page.evaluate((url) => {
    const frame = document.createElement('iframe')
    frame.id = 'e2e-map'
    frame.src = url
    frame.title = 'Map'
    frame.referrerPolicy = 'strict-origin-when-cross-origin'
    frame.style.cssText = 'position:fixed;inset:0;width:100%;height:22rem;z-index:99999;border:0'
    document.body.appendChild(frame)
  }, src!)

  // El documento del mapa llegó (Google no lo rechazó) y el marco quedó en la dirección de Google, con el mapa dibujado.
  expect((await loaded).status()).toBe(200)
  const frame = page.frame({ url: /^https:\/\/www\.google\.com\/maps/ })
  expect(frame, 'the frame did not navigate to Google Maps').not.toBeNull()
  await frame!.waitForLoadState('load', { timeout: 60_000 })
  await expect.poll(async () => frame!.locator('canvas, img').count(), { timeout: 60_000 }).toBeGreaterThan(0)
  await expect(page.locator('#e2e-map')).toBeVisible()
  expect(blocked).toEqual([])
})
