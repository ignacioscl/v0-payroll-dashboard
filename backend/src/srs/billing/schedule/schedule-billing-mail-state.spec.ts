import {
  attentionRecipients,
  canonicalRecipients,
  markAttempted,
  deliveryTargets,
  doubtfulRecipients,
  mailStatusFrom,
  mergeResults,
  parseResults,
  retryRecipients,
  ruleEmails,
} from './schedule-billing-mail-state'

/** plans/plan-schedule-billing-v0, D6: el mail de una regla y día. */

describe('estado del mail por destinatario (D6)', () => {
  it('todo enviado, en lista negra o descartado → sent', () => {
    expect(mailStatusFrom({ 'a@x.com': 'sent', 'b@x.com': 'blacklisted', ' c@x.com': 'discarded' })).toBe('sent')
  })

  it('alguno no entregado o dudoso, con algún enviado → partial; sin ninguno enviado → failed', () => {
    expect(mailStatusFrom({ 'a@x.com': 'sent', 'b@x.com': 'not_delivered' })).toBe('partial')
    expect(mailStatusFrom({ 'a@x.com': 'sent', 'b@x.com': 'doubtful' })).toBe('partial')
    expect(mailStatusFrom({ 'a@x.com': 'not_delivered' })).toBe('failed')
  })

  it('solo «no entregado» se reintenta; lo dudoso nunca', () => {
    const r = { 'a@x.com': 'sent', 'b@x.com': 'not_delivered', 'c@x.com': 'doubtful' } as const
    expect(retryRecipients(r)).toEqual(['b@x.com'])
    expect(doubtfulRecipients(r)).toEqual(['c@x.com'])
  })

  it('un reintento pisa solo a los que se volvieron a mandar', () => {
    const merged = mergeResults({ 'a@x.com': 'sent', 'b@x.com': 'not_delivered' }, { 'b@x.com': 'sent' })
    expect(merged).toEqual({ 'a@x.com': 'sent', 'b@x.com': 'sent' })
    expect(mailStatusFrom(merged)).toBe('sent')
  })

  it('JSON roto o vacío = sin resultados', () => {
    expect(parseResults(null)).toEqual({})
    expect(parseResults('[1]')).toEqual({})
    expect(parseResults('{')).toEqual({})
  })

  it('emails de la regla separados por coma, sin vacíos', () => {
    expect(ruleEmails(' a@x.com, b@x.com,,')).toEqual(['a@x.com', 'b@x.com'])
    expect(ruleEmails(null)).toEqual([])
  })

  it('una dirección repetida (sin importar mayúsculas) queda una vez, con su primera forma', () => {
    expect(ruleEmails('a@x.com, A@X.com ,b@x.com,a@x.com')).toEqual(['a@x.com', 'b@x.com'])
  })

  it('los pedidos se pasan a la clave de la regla; los ajenos se separan', () => {
    expect(canonicalRecipients(['a@x.com', 'B@x.com'], ['A@X.COM', 'b@x.com', 'a@x.com', 'z@x.com'])).toEqual({
      found: ['a@x.com', 'B@x.com'],
      foreign: ['z@x.com'],
    })
  })

  it('lo que se intenta queda dudoso hasta que conteste el PHP; dudosas y descartadas piden atención', () => {
    const marked = markAttempted({ 'a@x.com': 'sent', 'b@x.com': 'not_delivered' }, ['b@x.com'])
    expect(marked).toEqual({ 'a@x.com': 'sent', 'b@x.com': 'doubtful' })
    expect(attentionRecipients({ ...marked, 'c@': 'discarded' })).toEqual({ doubtful: ['b@x.com'], discarded: ['c@'] })
  })
})

describe('deliveryTargets (D6)', () => {
  it('solo una regla que generó con alcance válido tiene mail', () => {
    for (const status of ['blocked', 'skipped', 'failed'] as const) {
      expect(deliveryTargets(status, 'pending', {})).toEqual({ deliver: false })
    }
  })

  it('pending → a todos; failed / partial → solo a los no entregados', () => {
    expect(deliveryTargets('generated', 'pending', {})).toEqual({ deliver: true })
    expect(deliveryTargets('nothing', 'pending', {})).toEqual({ deliver: true })
    expect(deliveryTargets('generated', 'partial', { 'a@x.com': 'sent', 'b@x.com': 'not_delivered' })).toEqual({
      deliver: true,
      recipients: ['b@x.com'],
    })
    expect(deliveryTargets('generated', 'partial', { 'a@x.com': 'sent', 'b@x.com': 'doubtful' })).toEqual({ deliver: false })
  })

  it('sent, unknown, suppressed y no_recipients no se entregan solos', () => {
    for (const s of ['sent', 'unknown', 'suppressed', 'no_recipients'] as const) {
      expect(deliveryTargets('generated', s, {})).toEqual({ deliver: false })
    }
  })
})
