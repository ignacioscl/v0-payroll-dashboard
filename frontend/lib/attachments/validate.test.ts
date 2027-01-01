import { describe, expect, it } from 'vitest'

import type { AttachmentRules } from './attachments'
import { checkAttachmentUpload, maxTransportBytes, servedAttachmentHeaders, wrongTypeMessage } from './validate'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])
const PDF = Buffer.from('%PDF-1.7')
const REDUCED: AttachmentRules = { kinds: ['image', 'pdf'], maxMb: 1, reduceImage: { maxWidth: 800, maxHeight: 600, quality: 0.6 } }
const AS_IS: AttachmentRules = { ...REDUCED, reduceImage: null }

const json = (bytes: Buffer) => Buffer.from(JSON.stringify({ img: `data:image/jpeg;base64,${bytes.toString('base64')}` }))
async function multipart(bytes: Buffer): Promise<{ type: string; body: Uint8Array }> {
  const form = new FormData()
  form.append('file', new File([new Uint8Array(bytes)], 'x'))
  const res = new Response(form)
  return { type: res.headers.get('content-type')!, body: new Uint8Array(await res.arrayBuffer()) }
}
async function checkFile(bytes: Buffer, rules: AttachmentRules) {
  const { type, body } = await multipart(bytes)
  return checkAttachmentUpload(type, body, rules)
}

describe('el archivo real según las reglas de la pantalla (D8)', () => {
  it('con reducción: la imagen entra solo como JPEG en el JSON; en el multipart, solo PDF', async () => {
    expect(await checkAttachmentUpload('application/json', json(JPEG), REDUCED)).toEqual({ ok: true })
    expect(await checkFile(PDF, REDUCED)).toEqual({ ok: true })
    expect(await checkFile(JPEG, REDUCED)).toMatchObject({ ok: false, status: 400 })
  })

  it('sin reducción: JPEG y PNG entran como archivo, y el JSON no', async () => {
    expect(await checkFile(JPEG, AS_IS)).toEqual({ ok: true })
    expect(await checkFile(PNG, AS_IS)).toEqual({ ok: true })
    expect(await checkAttachmentUpload('application/json', json(JPEG), AS_IS)).toMatchObject({ ok: false, status: 400 })
  })

  it('un HTML disfrazado y un tipo que la pantalla no acepta → 400', async () => {
    expect(await checkFile(Buffer.from('<html>'), AS_IS)).toMatchObject({ ok: false, status: 400 })
    const onlyImages: AttachmentRules = { ...AS_IS, kinds: ['image'] }
    expect(await checkFile(PDF, onlyImages)).toEqual({ ok: false, status: 400, error: 'Only images are allowed.' })
  })

  it('pasado el tope de la pantalla → 413 con ese tope', async () => {
    const big = Buffer.concat([PDF, Buffer.alloc(1024 * 1024)])
    expect(await checkFile(big, AS_IS)).toEqual({ ok: false, status: 413, error: 'The file is over 1 MB.' })
    expect(maxTransportBytes(AS_IS)).toBeGreaterThan(1024 * 1024)
  })

  it('el cartel de Expenses no cambió', () => {
    expect(wrongTypeMessage(REDUCED)).toBe('Only images or PDF are allowed.')
  })
})

describe('servir un adjunto (3.14)', () => {
  it('el Node responde text/html → se descarga como octet-stream, con sandbox', () => {
    const h = servedAttachmentHeaders('text/html', 'x.html')
    expect(h['Content-Type']).toBe('application/octet-stream')
    expect(h['Content-Disposition']).toMatch(/^attachment;/)
    expect(h['Content-Security-Policy']).toBe('sandbox')
    expect(h['X-Content-Type-Options']).toBe('nosniff')
  })

  it('un PDF sale inline con nosniff y sin sandbox', () => {
    const h = servedAttachmentHeaders('application/pdf', 'a.pdf')
    expect(h['Content-Disposition']).toMatch(/^inline;/)
    expect(h['X-Content-Type-Options']).toBe('nosniff')
    expect(h['Content-Security-Policy']).toBeUndefined()
  })
})
