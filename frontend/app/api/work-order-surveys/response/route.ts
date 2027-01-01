import { NextResponse } from 'next/server'

import { getSrsSession } from '@/lib/auth/session'
import { resolveLegacyPublicUrl } from '@/lib/legacy-origin'

export const dynamic = 'force-dynamic'

/** La respuesta de una encuesta en legacy: recibe por POST el campo `token` (el enlace firmado). */
const SURVEY_RESPONSE_PATH = '/modulos/survey/php/survey_response.php'

/**
 * La respuesta de una encuesta de una WO (plans/plan-wo-v0-e1-lista, D-J y §16 M6): el formulario de la lista (campo
 * `token`, en otra pestaña) llega acá y sigue a legacy con **307**, que repite el mismo POST con su cuerpo. Así el
 * navegador no necesita conocer la dirección de legacy (sale de la sesión, entre los orígenes permitidos) y el token no
 * va en ninguna dirección. No lee ni guarda el token.
 */
export async function POST() {
  const session = await getSrsSession()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const legacyBase = resolveLegacyPublicUrl(session.user.legacyOrigin)
  return NextResponse.redirect(`${legacyBase}${SURVEY_RESPONSE_PATH}`, 307)
}

export function GET() {
  return NextResponse.json({ error: 'Method Not Allowed' }, { status: 405, headers: { Allow: 'POST' } })
}
