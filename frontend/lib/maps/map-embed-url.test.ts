import { describe, expect, it } from 'vitest'

import { contentSecurityPolicy } from '../../next.config.mjs'
import { mapEmbedUrl } from './map-embed-url'

describe('mapEmbedUrl', () => {
  it('arma la vista satelital en el punto', () => {
    expect(mapEmbedUrl(25.7617, -80.1918)).toBe('https://www.google.com/maps?q=25.7617,-80.1918&t=k&z=18&output=embed')
  })

  it('sin un punto válido no arma nada', () => {
    expect(mapEmbedUrl(Number.NaN, 0)).toBeNull()
    expect(mapEmbedUrl(91, 0)).toBeNull()
    expect(mapEmbedUrl(0, -181)).toBeNull()
  })

  it('la política de seguridad permite ese origen, y ningún otro, dentro de un marco', () => {
    const origin = new URL(mapEmbedUrl(0, 0)!).origin
    const frameSrc = contentSecurityPolicy.split('; ').find((d) => d.startsWith('frame-src '))
    expect(frameSrc).toBe(`frame-src ${origin}`)
  })
})
