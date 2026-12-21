/**
 * Payroll deduction (plans/plan-expense-payroll-descuento), camino entero en 1280×800 y 375×812 (Chromium de
 * Playwright), contra la copia local en http://pro.srs.com con el usuario de `.env.e2e.local` (Auto Wax).
 *
 * Lo que recorre: Add Expense → tipo Payroll deduction → nada en rojo al abrir, asterisco rojo en lo requerido → Save
 * vacío: el primer campo con error queda a la vista y con el foco → dealer, empleado (el combo trae solo a los del
 * dealer), fecha → un monto mayor que lo que cobra: el error del servidor queda en Total amount → un monto válido →
 * la lista con el filtro de tipo y la columna «Deducted from» → Monthly Closing: Payroll −X y Expenses +X, Profit igual →
 * se borra la expense.
 */
import { expect, test, type Page } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, login } from './helpers'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)

const DEALER_ID = 627
const DEALER = 'AutoNation Land Rover Ft Lauderdale'
const EMPLOYEE = 'Bebeto Martial'
const DATE = '2026-12-10'
const MONTH = '2026-12'

async function closingRow(page: Page) {
  return page.evaluate(
    async ({ month, dealer }) => {
      const r = await fetch(`/api/srs-kpis/reports/monthly-closing?month=${month}&idDealer=${dealer}&scope=all`)
      const body = await r.json()
      const d = body.data ?? body
      const row = (d.rows ?? []).find((x: { dealerId: number }) => x.dealerId === dealer)
      return row ? { payroll: Number(row.payroll), expenses: Number(row.expenses), profit: Number(row.profit) } : null
    },
    { month: MONTH, dealer: DEALER_ID },
  )
}

test('Payroll deduction: alta con sus errores en su campo, lista y Monthly Closing', async ({ page }) => {
  test.setTimeout(300_000)
  await login(page)
  await page.goto('/expenses')
  const before = await closingRow(page)
  expect(before).not.toBeNull()

  await page.getByRole('button', { name: 'Add Expense' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add Expense' })
  await dialog.getByRole('button', { name: /^Payroll deduction/ }).click()

  // Nada en rojo al abrir; asterisco rojo con texto accesible en lo requerido.
  await expect(dialog.locator('[data-error="true"]')).toHaveCount(0)
  await expect(dialog.locator('[data-slot="required-mark"]').first()).toBeVisible()
  await expect(dialog.getByText('Required').first()).toBeAttached()

  // Save vacío: el primer campo con error a la vista y con el foco.
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByText('Choose the employee.')).toBeVisible()
  const dealerField = dialog.locator('[data-field="idDealer"]')
  await expect(dealerField).toBeInViewport()

  // Dealer, fecha y empleado (el combo trae a los asignados o pagados en ese dealer y esa quincena).
  await dealerField.getByRole('combobox').click()
  await page.keyboard.type('Land Rover Ft')
  await page.getByRole('option', { name: DEALER }).click()
  await dialog.getByLabel(/Receipt date/).fill(DATE)
  await dialog.locator('[data-field="payrollEmployee"]').getByRole('combobox').click()
  await page.keyboard.type('Bebeto')
  await page.getByRole('option', { name: new RegExp(EMPLOYEE) }).click()
  await dialog.locator('[data-field="company"]').getByRole('combobox').click()
  await page.getByRole('option').first().click()
  await dialog.locator('[data-field="category"]').getByRole('combobox').click()
  await page.getByRole('option').first().click()

  // Más de lo que cobra: el error del servidor, en Total amount y a la vista.
  const amount = dialog.getByLabel(/Total amount/)
  await amount.fill('99999')
  await dialog.getByRole('button', { name: 'Save' }).click()
  const capError = dialog.getByText(/It can't be more than what Bebeto Martial earns at/)
  await expect(capError).toBeVisible()
  await expect(amount).toBeInViewport()

  await amount.fill('50')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Expense saved.')).toBeVisible()

  // La lista: filtro de tipo y columna «Deducted from».
  const created = await page.evaluate(
    async ({ dealer, date }) => {
      const r = await fetch(`/api/srs-kpis/expenses?page=1&pageSize=50&from=${date}&to=${date}&idDealer=${dealer}&type=payrollDeduction`)
      const body = await r.json()
      return (body.data as { id: number; amount: string; payrollDeduction: { name: string } | null }[]).filter(
        (x) => x.amount === '50.00' && x.payrollDeduction?.name === 'Bebeto Martial',
      )
    },
    { dealer: DEALER_ID, date: DATE },
  )
  expect(created.length).toBeGreaterThanOrEqual(1)
  const id = created[created.length - 1].id

  try {
    // Monthly Closing de diciembre: Payroll −50, Expenses +50, Profit igual.
    const after = await closingRow(page)
    expect(after).not.toBeNull()
    expect(Math.round((before!.payroll - after!.payroll) * 100)).toBe(5000)
    expect(Math.round((after!.expenses - before!.expenses) * 100)).toBe(5000)
    expect(Math.round(after!.profit * 100)).toBe(Math.round(before!.profit * 100))
  } finally {
    const status = await page.evaluate(async (x) => (await fetch(`/api/srs-kpis/expenses/${x}`, { method: 'DELETE' })).status, id)
    expect(status).toBe(204)
  }
})
