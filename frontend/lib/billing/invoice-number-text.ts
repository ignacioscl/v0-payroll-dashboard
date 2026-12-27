import type { TranslateFn } from '@/lib/i18n/locale-context'

/** El número de la invoice con su nombre («Invoice #3561»), para el renglón de abajo del título de un cuadro. */
export function invoiceNumberText(label: string, t: TranslateFn): string {
  return t('invoices.invoiceNumber', { invoice: label.replace(/^#/, '') })
}
