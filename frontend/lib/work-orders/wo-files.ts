/**
 * Fotos y adjuntos de una WO (plans/plan-wo-v0-e1-lista, D-K y §16 M6): lo que comparten las rutas de Next
 * (`app/api/work-order-files/…`) y las ventanas. Funciones puras, con su test (`wo-files.test.ts`).
 *
 * El navegador nunca habla con el Node: pide a las rutas de Next, que antes le preguntan al Nest si la WO es del usuario.
 */

export type WoFileKind = 'photos' | 'attachments'

/** Un nombre de archivo que se puede pedir: letras, números, punto, guion y guion bajo; nunca empieza con punto. */
const WO_FILE_NAME_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/

export function isSafeWoFileName(name: unknown): name is string {
  return typeof name === 'string' && WO_FILE_NAME_RE.test(name)
}

/**
 * Los nombres que devolvió el Node (un arreglo JSON de nombres), listos para mostrar y para validar un pedido: solo
 * textos, sin carpeta, sin repetidos y con el patrón de arriba. Un nombre que no lo cumple no se lista (tampoco se
 * podría pedir).
 */
export function woFileNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (isSafeWoFileName(item) && !out.includes(item)) out.push(item)
  }
  return out
}

/** Las imágenes que se ven en la ventana (legacy: JPG, JPEG, PNG y GIF); lo demás es un enlace. */
const IMAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
}

/** El tipo con que se sirve a la vista un archivo, por su extensión; `null` = no es una imagen: se descarga. */
export function woFileImageType(name: string): string | null {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return null
  return IMAGE_TYPES[name.slice(dot + 1).toLowerCase()] ?? null
}

export function isWoImageFile(name: string): boolean {
  return woFileImageType(name) !== null
}

/** La ruta de Next que lista las fotos o los adjuntos de una WO. */
export function woFilesListUrl(idInvoice: number, kind: WoFileKind): string {
  return `/api/work-order-files/${idInvoice}/${kind}`
}

/** La ruta de Next de un archivo de la lista. */
export function woFileUrl(idInvoice: number, kind: WoFileKind, name: string): string {
  return `${woFilesListUrl(idInvoice, kind)}/${encodeURIComponent(name)}`
}

export type WoFilesEnv = 'production' | 'test'

/**
 * Lo que legacy le pide hoy al Node (plans/plan-wo-v0-e1-lista/hechos/02-detalle-modales-avisos.md §3.2 y §4), como
 * ruta desde la raíz del Node. Fuera de producción: `?env=test` en la lista y las carpetas `_test` en los archivos.
 */
export function nodeWoFilesListPath(kind: WoFileKind, idCar: number, idInvoice: number, env: WoFilesEnv): string {
  const path = `/${idCar}/${kind === 'photos' ? 'invoice' : 'wo'}/${idInvoice}`
  return env === 'test' ? `${path}?env=test` : path
}

export function nodeWoFilePath(kind: WoFileKind, idCar: number, idInvoice: number, name: string, env: WoFilesEnv): string {
  const folder = kind === 'photos' ? 'invoices' : 'wo'
  return `/${env === 'test' ? `${folder}_test` : folder}/img/${idCar}/${idInvoice}/${encodeURIComponent(name)}`
}
