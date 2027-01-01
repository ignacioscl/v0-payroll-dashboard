import { describe, expect, it } from 'vitest'

import { nextImageIndex } from './image-viewer-index'

describe('nextImageIndex', () => {
  it('avanza y retrocede', () => {
    expect(nextImageIndex(0, 1, 3)).toBe(1)
    expect(nextImageIndex(2, -1, 3)).toBe(1)
  })

  it('da la vuelta en las dos puntas', () => {
    expect(nextImageIndex(2, 1, 3)).toBe(0)
    expect(nextImageIndex(0, -1, 3)).toBe(2)
  })

  it('con una sola foto, o ninguna, se queda', () => {
    expect(nextImageIndex(0, 1, 1)).toBe(0)
    expect(nextImageIndex(0, -1, 0)).toBe(0)
  })
})
