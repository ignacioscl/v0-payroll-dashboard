/**
 * Work Orders: lo que solo ven algunas empresas (plans/plan-wo-v0-e0-preparacion, T6; decisión 7 del plan maestro,
 * plans/plan-migracion-wo-v0). En legacy el número de la empresa está escrito en el código; en PRO es una lista por
 * variable de entorno, leída solo acá. Ningún otro archivo de Work Orders mira `process.env`.
 *
 * - **Sin la línea** vale la lista de hoy (las constantes de abajo): en PROD no hace falta tocar nada.
 * - **Con la línea vacía**, ninguna empresa.
 * - El formato lo valida el arranque (`config/env.validation.ts`): con una línea mal escrita el Nest no arranca.
 *
 * Las cinco se comparan contra **la empresa de la sesión** (D3), la que devuelve `WorkOrdersAccessService`. Al navegador
 * viajan ya resueltas para esa sesión, en el `/config` de la pantalla (etapa 1), nunca las listas.
 */
import { COMPANY_LIST } from '../../config/env.validation'

/** Nombres de estado alternativos («Service Requested», «Service Accepted», …): `public/js/app.manager_workflow.js:3`. */
export const WO_STATUS_ALT_NAMES_COMPANIES_DEFAULT: readonly number[] = [232]

/** La fila pintada según la promesa: `public/modulos/invoices/js/app.invoice_main_table.js:418`. */
export const WO_PROMISE_ROW_HIGHLIGHT_COMPANIES_DEFAULT: readonly number[] = [232]

/** «Envelope Label» y «Vehicle Receiving Report»: `public/modulos/invoices/html/modal_send_email.html:338` y `:350`. */
export const WO_ENVELOPE_LABEL_RECEIVING_REPORT_COMPANIES_DEFAULT: readonly number[] = [61, 188]

/** «Key Label»: `public/modulos/invoices/html/modal_send_email.html:342`. */
export const WO_KEY_LABEL_COMPANIES_DEFAULT: readonly number[] = [61, 188, 701]

/**
 * RO y PO que se completan solos en el alta, con los de la última WO del auto: `id_3detailing` del `config.ini` de legacy
 * (`public/modulos/invoices/api/api.invoice.php:203-214`). 606 es el valor del `config.ini` de PROD (Ignacio, 30/12/2026)
 * y el de desarrollo. Si cambia, se cambia acá y en los dos archivos de ejemplo.
 */
export const WO_AUTOFILL_RO_PO_COMPANIES_DEFAULT: readonly number[] = [606]

function companyList(name: string, fallback: readonly number[]): number[] {
  const raw = process.env[name]?.trim()
  if (raw === undefined) return [...fallback]
  // El mismo criterio con que el arranque valida la línea (`COMPANY_LIST`): acá no llega una lista que allá no pasó.
  if (!COMPANY_LIST.test(raw)) throw new Error(`${name} must be a comma-separated list of company ids (example: 61,188) or empty`)
  return [...new Set(raw.split(',').filter((part) => part.trim() !== '').map((part) => Number(part)))]
}

export function woStatusAltNamesCompanies(): number[] {
  return companyList('WO_STATUS_ALT_NAMES_COMPANIES', WO_STATUS_ALT_NAMES_COMPANIES_DEFAULT)
}

export function woPromiseRowHighlightCompanies(): number[] {
  return companyList('WO_PROMISE_ROW_HIGHLIGHT_COMPANIES', WO_PROMISE_ROW_HIGHLIGHT_COMPANIES_DEFAULT)
}

export function woEnvelopeLabelReceivingReportCompanies(): number[] {
  return companyList('WO_ENVELOPE_LABEL_RECEIVING_REPORT_COMPANIES', WO_ENVELOPE_LABEL_RECEIVING_REPORT_COMPANIES_DEFAULT)
}

export function woKeyLabelCompanies(): number[] {
  return companyList('WO_KEY_LABEL_COMPANIES', WO_KEY_LABEL_COMPANIES_DEFAULT)
}

export function woAutofillRoPoCompanies(): number[] {
  return companyList('WO_AUTOFILL_RO_PO_COMPANIES', WO_AUTOFILL_RO_PO_COMPANIES_DEFAULT)
}
