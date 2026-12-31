import { describe, expect, it } from 'vitest'

import {
  isSafeWoFileName,
  isWoImageFile,
  nodeWoFilePath,
  nodeWoFilesListPath,
  woFileImageType,
  woFileNames,
  woFileUrl,
  woFilesListUrl,
} from '@/lib/work-orders/wo-files'
import { isWoSurveyToken, parseWoSurveys } from '@/lib/work-orders/wo-surveys'
import { WO_DAMAGE_COLS, WO_DAMAGE_ROWS, parseWoDamage, woLogChangeText, woRepetitionCar, woServicesLine } from '@/lib/work-orders/wo-windows'

describe('nombres de archivo de fotos y adjuntos', () => {
  it('acepta letras, números, punto, guion y guion bajo', () => {
    for (const name of ['a.jpg', 'IMG_2026-12-30.PNG', '1735571234567.jpeg', 'scan.v2.pdf', 'sin_extension', 'del_foto.jpg']) {
      expect(isSafeWoFileName(name), name).toBe(true)
    }
  })

  it('rechaza todo lo demás: rutas, espacios, vacíos, ocultos y lo que no es texto', () => {
    const bad = ['', '.', '..', '.env', '../a.jpg', 'a/b.jpg', 'a\\b.jpg', 'a b.jpg', 'a.jpg?x=1', 'a%2Fb.jpg', 'ñandú.jpg', 'a.jpg\n', `${'a'.repeat(201)}`, 7, null, undefined, ['a.jpg']]
    for (const name of bad) expect(isSafeWoFileName(name), String(name)).toBe(false)
  })

  it('de la lista del Node quedan solo los nombres válidos, sin repetidos y en su orden', () => {
    expect(woFileNames(['b.jpg', 'a.png', 'b.jpg', '../x', 3, null, 'c d.gif'])).toEqual(['b.jpg', 'a.png'])
    expect(woFileNames({ files: ['a.jpg'] })).toEqual([])
    expect(woFileNames(null)).toEqual([])
  })

  it('JPG, JPEG, PNG y GIF se ven; lo demás es un enlace', () => {
    expect(woFileImageType('a.jpg')).toBe('image/jpeg')
    expect(woFileImageType('a.JPEG')).toBe('image/jpeg')
    expect(woFileImageType('a.Png')).toBe('image/png')
    expect(woFileImageType('a.gif')).toBe('image/gif')
    for (const name of ['a.pdf', 'a.svg', 'a.html', 'a.webp', 'jpg', 'a.jpg.exe']) expect(isWoImageFile(name), name).toBe(false)
  })

  it('las rutas de Next y lo que se le pide al Node, como legacy', () => {
    expect(woFilesListUrl(501, 'photos')).toBe('/api/work-order-files/501/photos')
    expect(woFileUrl(501, 'attachments', 'a.jpg')).toBe('/api/work-order-files/501/attachments/a.jpg')
    expect(nodeWoFilesListPath('photos', 77, 501, 'production')).toBe('/77/invoice/501')
    expect(nodeWoFilesListPath('attachments', 77, 501, 'production')).toBe('/77/wo/501')
    expect(nodeWoFilesListPath('photos', 77, 501, 'test')).toBe('/77/invoice/501?env=test')
    expect(nodeWoFilePath('photos', 77, 501, 'a.jpg', 'production')).toBe('/invoices/img/77/501/a.jpg')
    expect(nodeWoFilePath('photos', 77, 501, 'a.jpg', 'test')).toBe('/invoices_test/img/77/501/a.jpg')
    expect(nodeWoFilePath('attachments', 77, 501, 'a.pdf', 'production')).toBe('/wo/img/77/501/a.pdf')
    expect(nodeWoFilePath('attachments', 77, 501, 'a.pdf', 'test')).toBe('/wo_test/img/77/501/a.pdf')
  })
})

describe('woLogChangeText: el cambio del historial, como texto', () => {
  it('quita las etiquetas y pasa los <br> a renglones', () => {
    expect(woLogChangeText('Change Status from <b>Arrived</b> to <b>In Process</b><br>Note: ok<br/>')).toBe('Change Status from Arrived to In Process\nNote: ok')
  })

  it('nunca deja pasar una etiqueta, tampoco un script', () => {
    const text = woLogChangeText('<script>alert(1)</script><img src=x onerror=alert(1)>hola')
    expect(text).toBe('alert(1)hola')
    expect(text).not.toMatch(/<[a-z]/i)
  })

  it('lee las entidades comunes y deja el texto como está', () => {
    expect(woLogChangeText('R&amp;D &lt;2&gt; &quot;x&quot;&nbsp;y &#39;z&#039;')).toBe('R&D <2> "x" y \'z\'')
    expect(woLogChangeText('precio 3 < 5')).toBe('precio 3 < 5')
    expect(woLogChangeText(null)).toBe('')
  })
})

describe('parseWoDamage: el croquis de 14 × 8', () => {
  const matrix = () => Array.from({ length: WO_DAMAGE_ROWS }, () => Array.from({ length: WO_DAMAGE_COLS }, () => false))

  it('sin daños (nulo, el texto «null», algo que no es JSON o no es una matriz): los 112 cuadros en falso', () => {
    for (const damage of [null, undefined, '', 'null', '{bad', '{"a":1}', '7']) {
      const cells = parseWoDamage(damage)
      expect(cells).toHaveLength(112)
      expect(cells.some(Boolean)).toBe(false)
    }
  })

  it('marca los cuadros dañados en orden de lectura, fila por fila', () => {
    const m = matrix()
    m[0][0] = true
    m[2][5] = true
    m[13][7] = true
    const cells = parseWoDamage(JSON.stringify(m))
    expect(cells.flatMap((on, i) => (on ? [i] : []))).toEqual([0, 2 * 8 + 5, 13 * 8 + 7])
  })

  it('una matriz más grande o con filas de menos no rompe: se leen 14 × 8', () => {
    const big = Array.from({ length: 20 }, () => Array.from({ length: 12 }, () => true))
    expect(parseWoDamage(JSON.stringify(big)).filter(Boolean)).toHaveLength(112)
    expect(parseWoDamage(JSON.stringify([[true], 'x', null])).filter(Boolean)).toHaveLength(1)
  })
})

describe('repeticiones', () => {
  it('el auto: año, marca, modelo y color, y el VIN', () => {
    expect(woRepetitionCar({ vin: '1HGCY2F57RA091346', carYear: 2025, carMake: 'Honda', carModel: 'Accord', carColor: 'Blue' })).toBe(
      '2025 Honda Accord Blue · 1HGCY2F57RA091346',
    )
    expect(woRepetitionCar({ vin: 'V1', carYear: null, carMake: '', carModel: '', carColor: null })).toBe('V1')
  })

  it('los servicios, en un renglón', () => {
    expect(woServicesLine([{ name: 'Detail > Wash (2.00)' }, { name: 'Wax' }])).toBe('Detail > Wash (2.00), Wax')
  })
})

describe('encuestas', () => {
  it('lee la respuesta esperada de PHP', () => {
    const body = { data: { surveys: [{ date: '12/27/26', author: 'Karen', token: 'abc.DEF-123_x' }, { date: '12/28/26', author: 'Luis', token: 't2' }] } }
    expect(parseWoSurveys(body)).toEqual([
      { date: '12/27/26', author: 'Karen', token: 'abc.DEF-123_x' },
      { date: '12/28/26', author: 'Luis', token: 't2' },
    ])
  })

  it('otra forma, o una encuesta sin token que sirva, se descarta', () => {
    expect(parseWoSurveys(null)).toEqual([])
    expect(parseWoSurveys({ data: {} })).toEqual([])
    expect(parseWoSurveys({ surveys: [{ token: 'a' }] })).toEqual([])
    expect(parseWoSurveys({ data: { surveys: [{ date: 'd', author: 'a' }, { token: 'con espacio' }, { token: '' }, { token: 'ok', author: 5 }] } })).toEqual([
      { date: '', author: '', token: 'ok' },
    ])
  })

  it('un token es un texto corto sin espacios ni comillas', () => {
    expect(isWoSurveyToken('eyJhbGciOi.J9-_=+/')).toBe(true)
    for (const token of ['', 'a b', 'a"b', "a'b", 'a<b', 'a\nb', 'x'.repeat(2049), 3, null]) expect(isWoSurveyToken(token)).toBe(false)
  })
})
