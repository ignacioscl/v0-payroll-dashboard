/**
 * Las encuestas de una WO (plans/plan-wo-v0-e1-lista, D-J y §16 M6). Todo lo de encuestas del front vive en este
 * archivo y en `components/work-orders/wo-surveys-dialog.tsx`.
 *
 * **Pendiente del lado de legacy (T4):** `php/api/payroll/wo-surveys.php` todavía no existe. Cuando esté, tiene que
 * responder `{ data: { surveys: [{ date, author, token }] } }` a `POST { idInvoice }`; hasta entonces la ventana muestra
 * el texto de error.
 */

/** El endpoint PHP con token, por el proxy común a PHP (`/api/srs/…`). */
export const WO_SURVEYS_PHP_PATH = 'php/api/payroll/wo-surveys.php'

/**
 * La ruta de Next que lleva el formulario a la respuesta de la encuesta en legacy
 * (`/modulos/survey/php/survey_response.php`): el navegador no conoce la dirección de legacy, la resuelve el servidor.
 */
export const WO_SURVEY_RESPONSE_URL = '/api/work-order-surveys/response'

export interface WoSurvey {
  /** La fecha como la arma PHP (`MM/DD/YY`): se muestra tal cual. */
  date: string
  author: string
  /** El enlace firmado de la respuesta (lo firma `SurveyLinkService` en legacy). */
  token: string
}

/** Un token que se puede mandar en el formulario: texto corto, sin espacios ni saltos. */
export function isWoSurveyToken(token: unknown): token is string {
  return typeof token === 'string' && /^[^\s<>"']{1,2048}$/.test(token)
}

/** Las encuestas de la respuesta de PHP; lo que no tiene la forma esperada se descarta. */
export function parseWoSurveys(body: unknown): WoSurvey[] {
  const surveys = (body as { data?: { surveys?: unknown } } | null)?.data?.surveys
  if (!Array.isArray(surveys)) return []
  const out: WoSurvey[] = []
  for (const item of surveys) {
    const s = item as { date?: unknown; author?: unknown; token?: unknown } | null
    if (!s || !isWoSurveyToken(s.token)) continue
    out.push({ date: typeof s.date === 'string' ? s.date : '', author: typeof s.author === 'string' ? s.author : '', token: s.token })
  }
  return out
}

/**
 * Abre la respuesta de una encuesta en otra pestaña, mandando un formulario POST con el campo `token` (el token no va
 * en la dirección). Devuelve `false` si el token no sirve.
 */
export function openWoSurveyResponse(token: string, doc: Document = document): boolean {
  if (!isWoSurveyToken(token)) return false
  const form = doc.createElement('form')
  form.method = 'POST'
  form.action = WO_SURVEY_RESPONSE_URL
  form.target = '_blank'
  form.rel = 'noopener'
  form.style.display = 'none'
  const input = doc.createElement('input')
  input.type = 'hidden'
  input.name = 'token'
  input.value = token
  form.appendChild(input)
  doc.body.appendChild(form)
  form.submit()
  form.remove()
  return true
}
