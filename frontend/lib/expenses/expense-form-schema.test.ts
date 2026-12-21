/**
 * Esquema de Add / Edit Expense. Corre con `pnpm vitest run`.
 */
import { describe, expect, it } from 'vitest'

import {
  amountSplitTotal,
  carrySplitToMode,
  createExpenseFormSchema,
  currentSplitAmounts,
  duplicateExpenseFormValues,
  emptyExpenseFormValues,
  expenseFormValuesFromDetail,
  expenseFormValuesToPayload,
  type ExpenseFormValues,
} from './expense-form-schema'
import type { ExpenseSingleRow } from '@/lib/srs-expenses-api'

const m = {
  errDate: 'date',
  errAmount: 'amount',
  errPercent: 'percent',
  errPercentSum: 'sum {sum}',
  errChooseBranch: 'branch',
  errChooseTwoBranches: 'two',
  errChooseCompany: 'company',
  errChooseCategory: 'category',
  errUpTo: 'upto {n}',
  errChooseEmployee: 'employee',
}

const schema = createExpenseFormSchema({ todayNy: '2026-11-03', textOnly: false }, m)

const base = (over: Partial<ExpenseFormValues>): ExpenseFormValues => ({
  ...emptyExpenseFormValues('2026-11-03'),
  company: { id: 1, name: '441 Auto Rental' },
  category: { id: 1, name: 'Accident' },
  ...over,
})

const issues = (values: unknown) => {
  const r = schema.safeParse(values)
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
}

describe('createExpenseFormSchema, cambio de modo', () => {
  // Edit de un grupo By amount → By percentage: RHF desmonta la columna Amount y borra `amount`.
  // Antes daba «branches.286.amount: Required», un campo que no está en pantalla, y Save no hacía nada.
  it('By amount → By percentage: el error cae en el Percent que se ve, no en el Amount borrado', () => {
    const values = base({
      mode: 'percent',
      totalAmount: '154.00',
      branchIds: ['286', '344', '903'],
      branches: { '286': { percentage: '' }, '344': { percentage: '' }, '903': { percentage: '' } } as never,
    })
    expect(issues(values)).toEqual(['branches.286.percentage: percent'])
  })

  it('By percentage → By amount: el error cae en el Amount que se ve', () => {
    const values = base({
      mode: 'amount',
      branchIds: ['286', '344'],
      branches: { '286': { amount: '10.00' }, '344': { amount: '' } } as never,
    })
    expect(issues(values)).toEqual(['branches.344.amount: amount'])
  })

  it('By percentage que no suma 100: el error va a Dealers', () => {
    const values = base({
      mode: 'percent',
      totalAmount: '44.00',
      branchIds: ['755', '200', '199'],
      branches: { '755': { percentage: '44.00' }, '200': { percentage: '4' }, '199': { percentage: '10' } } as never,
    })
    expect(issues(values)).toEqual(['branchIds: sum 58.00'])
  })
})

describe('amountSplitTotal: el Total de By amount suma lo cargado aunque falte algún dealer', () => {
  // Mail de Juan (04/11): con un dealer sin monto el Total mostraba «—» y no podía controlar lo cargado.
  it('suma los montos escritos a mano, con o sin centavos', () => {
    const r = amountSplitTotal({
      mode: 'amount',
      totalAmount: '',
      branchIds: ['1', '2', '3'],
      branches: { '1': { percentage: '', amount: '150.00' }, '2': { percentage: '', amount: '75' }, '3': { percentage: '', amount: '140' } },
    })
    expect(r).toEqual({ total: '365.00', missing: 0 })
  })

  it('con dealers sin monto o con uno inválido: suma los demás y cuenta los que faltan', () => {
    const r = amountSplitTotal({
      mode: 'amount',
      totalAmount: '',
      branchIds: ['1', '2', '3', '4'],
      branches: {
        '1': { percentage: '', amount: '150.00' },
        '2': { percentage: '', amount: '' },
        '3': { percentage: '', amount: '1,200' },
        '4': { percentage: '', amount: '85' },
      },
    })
    expect(r).toEqual({ total: '235.00', missing: 2 })
  })

  it('sin ningún monto: total en cero y todos faltan', () => {
    const r = amountSplitTotal({ mode: 'amount', totalAmount: '', branchIds: ['1', '2'], branches: {} })
    expect(r).toEqual({ total: '0.00', missing: 2 })
  })
})

describe('carrySplitToMode: el modo nuevo arranca con el reparto que se veía', () => {
  // Captura de Ignacio (03/11): Equal $50.00 entre 3 dealers; al pasar a By amount quedaba en blanco.
  const equal = base({
    mode: 'equal',
    totalAmount: '50.00',
    branchIds: ['199', '200', '755'],
    branches: { '199': { percentage: '', amount: '' }, '200': { percentage: '', amount: '' }, '755': { percentage: '', amount: '' } },
  })

  it('Equal → By amount: cada dealer con su monto', () => {
    const r = carrySplitToMode(equal, 'amount')
    expect(r?.branches).toMatchObject({
      '199': { amount: '16.66' },
      '200': { amount: '16.67' },
      '755': { amount: '16.67' },
    })
    expect(r?.totalAmount).toBe('50.00')
  })

  it('Equal → By percentage: suman 100 y vuelven a dar los mismos montos', () => {
    const r = carrySplitToMode(equal, 'percent')
    const pcts = ['199', '200', '755'].map((id) => r?.branches[id].percentage)
    expect(pcts).toEqual(['33.32', '33.34', '33.34'])
    expect(currentSplitAmounts({ ...equal, mode: 'percent', branches: r!.branches })).toEqual({
      '199': '16.66',
      '200': '16.67',
      '755': '16.67',
    })
  })

  it('By amount → Equal: el total es la suma', () => {
    const amount = base({
      mode: 'amount',
      branchIds: ['286', '344', '903'],
      branches: { '286': { percentage: '', amount: '55' }, '344': { percentage: '', amount: '55' }, '903': { percentage: '', amount: '44' } },
    })
    expect(carrySplitToMode(amount, 'equal')?.totalAmount).toBe('154.00')
  })

  it('reparto incompleto (un porcentaje vacío): no se toca nada', () => {
    const percent = base({
      mode: 'percent',
      totalAmount: '44.00',
      branchIds: ['199', '200'],
      branches: { '199': { percentage: '44', amount: '' }, '200': { percentage: '', amount: '' } },
    })
    expect(carrySplitToMode(percent, 'amount')).toBeNull()
  })
})

describe('duplicateExpenseFormValues: «Duplicate» (tema 9, D12)', () => {
  const original: ExpenseSingleRow = {
    kind: 'single',
    id: 10,
    ticketDate: '2026-10-20',
    company: { id: 3, name: 'Tint Film Co' },
    category: { id: 4, name: 'Window Tint Film' },
    dealer: { id: 744, name: 'Lexus' },
    amount: '125.50',
    author: { id: 9, name: 'Juan' },
    createdBy: { id: 9, name: 'Juan' },
    status: 'approved',
    description: 'Film',
    receiptNumber: 'R-1',
    notes: 'nota',
    deleted: false,
    hasLog: false,
    hasAttachment: true,
    idExpRepetitive: 55,
  }

  it('copia todo menos la fecha (en blanco) y la regla recurrente', () => {
    const v = duplicateExpenseFormValues(original, '2026-11-03')
    expect(v.ticketDate).toBe('')
    expect(v.idExpRepetitive).toBeNull()
    expect(v).toMatchObject({
      mode: 'single',
      idDealer: '744',
      totalAmount: '125.50',
      company: { id: 3, name: 'Tint Film Co' },
      category: { id: 4, name: 'Window Tint Film' },
      description: 'Film',
      receiptNumber: 'R-1',
      notes: 'nota',
    })
  })

  it('lo cargó el mismo autor: la copia queda a nombre de quien duplica (sin «Assign to employee»)', () => {
    expect(duplicateExpenseFormValues(original, '2026-11-03').author).toBeNull()
  })

  it('estaba asignado a otro empleado: se copia la asignación', () => {
    const onBehalf = { ...original, createdBy: { id: 1, name: 'Admin' } }
    expect(duplicateExpenseFormValues(onBehalf, '2026-11-03').author).toEqual({ id: 9, nombre: 'Juan' })
  })

  it('sin elegir la fecha no se puede grabar', () => {
    expect(issues(duplicateExpenseFormValues(original, '2026-11-03'))).toEqual(['ticketDate: date'])
  })
})

describe('Payroll deduction (plans/plan-expense-payroll-descuento)', () => {
  const deduction = (over: Partial<ExpenseFormValues> = {}) =>
    base({ kind: 'payrollDeduction', idDealer: '627', totalAmount: '120.00', payrollEmployee: { id: 4321, nombre: 'Yoandris J Gomez' }, ...over })

  it('pide el empleado, el dealer y el monto, cada error en su campo', () => {
    expect(issues(deduction())).toEqual([])
    expect(issues(deduction({ payrollEmployee: null }))).toEqual(['payrollEmployee: employee'])
    expect(issues(deduction({ idDealer: '' }))).toEqual(['idDealer: branch'])
    expect(issues(deduction({ totalAmount: '' }))).toEqual(['totalAmount: amount'])
  })

  it('manda un solo dealer, el monto y el empleado, sin «Assign to employee»', () => {
    const payload = expenseFormValuesToPayload(deduction({ author: { id: 9, nombre: 'Otro' } }), { canAssign: true })
    expect(payload).toMatchObject({ mode: 'single', idDealer: 627, totalAmount: '120.00', payrollEmployeeId: 4321, idCompany: 1, idCategory: 1 })
    expect(payload.idAuthor).toBeUndefined()
    expect(payload.branches).toBeUndefined()
  })

  it('Edit de un descuento abre con el tipo y el empleado', () => {
    const detail = {
      kind: 'single',
      id: 7,
      ticketDate: '2026-11-03',
      company: { id: 1, name: '441 Auto Rental' },
      category: { id: 1, name: 'Accident' },
      dealer: { id: 627, name: 'D627' },
      amount: '120.00',
      author: { id: 2, name: 'Admin' },
      createdBy: { id: 2, name: 'Admin' },
      status: 'pending',
      description: '',
      receiptNumber: '',
      notes: '',
      deleted: false,
      hasLog: false,
      hasAttachment: false,
      payrollDeduction: { id: 4321, name: 'Yoandris J Gomez' },
    } as unknown as ExpenseSingleRow
    const values = expenseFormValuesFromDetail(detail, '2026-11-03')
    expect(values.kind).toBe('payrollDeduction')
    expect(values.payrollEmployee).toEqual({ id: 4321, nombre: 'Yoandris J Gomez' })
  })
})
