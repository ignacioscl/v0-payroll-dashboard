/**
 * Adjuntos de un gasto: el navegador habla con el BFF /api/expense-attachments/{idDealer}/{idExpense}
 * (T4 del plan), que reenvía al Node (`POST/GET /expenses/tickets/...`). Una imagen va como `img`
 * (data URL JPEG reducida a 800×600, como legacy); un PDF como `file` multipart. Máximo 10 MB. Lo que no es de gastos
 * (tipos, tope, reducción, cómo viaja) está en `lib/attachments/`.
 */

import {
  attachmentKind,
  attachmentProblem,
  attachmentTypeFromName,
  attachmentUploadInit,
  type AttachmentRules,
} from '@/lib/attachments/attachments'

export const EXPENSE_ATTACHMENT_RULES: AttachmentRules = {
  kinds: ['image', 'pdf'],
  maxMb: 10,
  reduceImage: { maxWidth: 800, maxHeight: 600, quality: 0.6 },
}

export function attachmentsBaseUrl(idDealer: number, idExpense: number): string {
  return `/api/expense-attachments/${idDealer}/${idExpense}`
}

export function attachmentFileUrl(idDealer: number, idExpense: number, filename: string): string {
  return `${attachmentsBaseUrl(idDealer, idExpense)}/${encodeURIComponent(filename)}`
}

export async function listAttachments(idDealer: number, idExpense: number): Promise<string[]> {
  const res = await fetch(attachmentsBaseUrl(idDealer, idExpense), { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to load attachments (${res.status})`)
  const body = (await res.json()) as { files?: string[] }
  return body.files ?? []
}

/**
 * «Duplicate» con «Copy attachments» (tema 9 de plan-reunion-juan-18-11): baja el adjunto del gasto original como
 * `File`, para subirlo al gasto nuevo con `uploadAttachment`. No hay endpoint de copia en el Node.
 */
export async function downloadAttachmentAsFile(idDealer: number, idExpense: number, filename: string): Promise<File> {
  const res = await fetch(attachmentFileUrl(idDealer, idExpense, filename), { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to download ${filename} (${res.status})`)
  const blob = await res.blob()
  const type = attachmentKind(new File([], filename, { type: blob.type })) ? blob.type : attachmentTypeFromName(filename)
  return new File([blob], filename, { type })
}

export interface UploadAttachmentResult {
  /** Nombre con el que quedó en el bucket (lo devuelve el Node), si vino. */
  filename: string | null
  /** `false` si el Node subió el archivo pero el registro en el log del gasto (Nest) falló. */
  logged: boolean
}

/**
 * Sube el archivo. Rechaza (throw) solo si la subida falló; si subió pero el BFF no pudo dejar el
 * registro en el log, resuelve con `logged: false` y el que llama avisa sin bloquear.
 */
export async function uploadAttachment(idDealer: number, idExpense: number, file: File): Promise<UploadAttachmentResult> {
  const problem = attachmentProblem(file, EXPENSE_ATTACHMENT_RULES)
  if (problem === 'type') throw new Error('Only images or PDF are allowed.')
  if (problem === 'size') throw new Error(`The file is over ${EXPENSE_ATTACHMENT_RULES.maxMb} MB.`)
  const init = await attachmentUploadInit(file, EXPENSE_ATTACHMENT_RULES)
  const res = await fetch(attachmentsBaseUrl(idDealer, idExpense), init)
  if (!res.ok) throw new Error(`Upload failed (${res.status})`)
  let body: { filename?: unknown; logged?: unknown } = {}
  try {
    body = (await res.json()) as typeof body
  } catch {
    body = {}
  }
  return {
    filename: typeof body.filename === 'string' ? body.filename : null,
    logged: body.logged !== false,
  }
}
