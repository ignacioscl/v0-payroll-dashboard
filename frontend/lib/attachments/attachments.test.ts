import { describe, expect, it } from 'vitest'

import {
  acceptOf,
  attachmentProblem,
  attachmentTypeFromName,
  attachmentUploadInit,
  reducedSize,
  withUploadedFile,
  type AttachmentRules,
} from './attachments'

describe('withUploadedFile', () => {
  it('adds the uploaded file to a list that does not have it yet', () => {
    expect(withUploadedFile(['a.pdf'], 'b.pdf')).toEqual(['a.pdf', 'b.pdf'])
    expect(withUploadedFile([], 'b.pdf')).toEqual(['b.pdf'])
    expect(withUploadedFile(undefined, 'b.pdf')).toEqual(['b.pdf'])
  })

  it('does not repeat a file already in the list', () => {
    expect(withUploadedFile(['b.pdf'], 'b.pdf')).toEqual(['b.pdf'])
  })
})

describe('attachmentTypeFromName (Duplicate, tema 9)', () => {
  it('pdf, png y el resto como JPEG, que es como el Node guarda las imágenes', () => {
    expect(attachmentTypeFromName('ticket.PDF')).toBe('application/pdf')
    expect(attachmentTypeFromName('a.png')).toBe('image/png')
    expect(attachmentTypeFromName('1731000000.jpg')).toBe('image/jpeg')
    expect(attachmentTypeFromName('sin-extension')).toBe('image/jpeg')
  })
})

describe('las reglas de cada pantalla (D8)', () => {
  const both: AttachmentRules = { kinds: ['image', 'pdf'], maxMb: 1, reduceImage: null }
  const onlyImages: AttachmentRules = { ...both, kinds: ['image'] }
  const file = (type: string, bytes = 10) => new File([new Uint8Array(bytes)], 'x', { type })

  it('tipo y tope', () => {
    expect(attachmentProblem(file('image/png'), both)).toBeNull()
    expect(attachmentProblem(file('application/pdf'), both)).toBeNull()
    expect(attachmentProblem(file('text/html'), both)).toBe('type')
    expect(attachmentProblem(file('application/pdf'), onlyImages)).toBe('type')
    expect(attachmentProblem(file('image/png', 1024 * 1024), both)).toBeNull()
    expect(attachmentProblem(file('image/png', 1024 * 1024 + 1), both)).toBe('size')
  })

  it('el selector del navegador ofrece lo mismo', () => {
    expect(acceptOf(both)).toBe('image/*,application/pdf')
    expect(acceptOf(onlyImages)).toBe('image/*')
  })

  it('sin reducción, la imagen viaja como archivo, igual que el PDF', async () => {
    const init = await attachmentUploadInit(file('image/png'), both)
    expect(init.body).toBeInstanceOf(FormData)
    expect((init.body as FormData).get('file')).toBeInstanceOf(File)
  })

  it('la reducción respeta la forma y no agranda (800×600, lo de Expenses)', () => {
    const max = { maxWidth: 800, maxHeight: 600 }
    expect(reducedSize(4000, 3000, max)).toEqual({ width: 800, height: 600 })
    expect(reducedSize(3000, 4000, max)).toEqual({ width: 450, height: 600 })
    expect(reducedSize(320, 200, max)).toEqual({ width: 320, height: 200 })
  })
})
