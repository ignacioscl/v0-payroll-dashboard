/**
 * La dirección del mapa incrustado de Google, vista satelital y sin clave (plans/plan-wo-v0-e0-preparacion, T8). El
 * origen es el que permite `frame-src` en `next.config.mjs`: si cambia acá, cambia allá (`map-embed-url.test.ts`).
 */
export function mapEmbedUrl(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  return `https://www.google.com/maps?q=${lat},${lng}&t=k&z=18&output=embed`
}
