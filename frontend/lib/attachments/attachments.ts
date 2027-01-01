/**
 * Lo común de toda subida de archivos (plans/plan-wo-v0-e0-preparacion, T7 y D8): qué se acepta, el tope, si la imagen se
 * reduce y cómo viaja. Cada pantalla arma sus reglas (`AttachmentRules`) y pone sus rutas; en el servidor, lo mismo lo
 * controla `lib/attachments/validate.ts` con esas mismas reglas. La primera que lo usó es Expenses (`lib/expense-attachments.ts`).
 */

export type AttachmentKind = 'image' | 'pdf'

export interface ImageReduction {
  maxWidth: number
  maxHeight: number
  /** Calidad del JPEG, de 0 a 1. */
  quality: number
}

export interface AttachmentRules {
  kinds: readonly AttachmentKind[]
  /** Tope del archivo, en MB enteros (es lo que dicen los carteles). */
  maxMb: number
  /** Cómo se achica la imagen antes de subir (viaja como JPEG en un JSON `{ img }`). `null` = se sube como está. */
  reduceImage: ImageReduction | null
}

export function maxBytesOf(rules: AttachmentRules): number {
  return rules.maxMb * 1024 * 1024
}

export function attachmentKind(file: File): AttachmentKind | null {
  if (file.type === 'application/pdf') return 'pdf'
  if (file.type.startsWith('image/')) return 'image'
  return null
}

/** Por qué no se puede subir: el tipo o el tamaño. `null` = se puede. */
export function attachmentProblem(file: File, rules: AttachmentRules): 'type' | 'size' | null {
  const kind = attachmentKind(file)
  if (!kind || !rules.kinds.includes(kind)) return 'type'
  return file.size > maxBytesOf(rules) ? 'size' : null
}

/** El `accept` del `<input type="file">`. */
export function acceptOf(rules: AttachmentRules): string {
  return rules.kinds.map((kind) => (kind === 'image' ? 'image/*' : 'application/pdf')).join(',')
}

/** Tipo del adjunto por su nombre, cuando el bucket no lo manda: el Node guarda `.jpg` o `.pdf`. */
export function attachmentTypeFromName(filename: string): string {
  const ext = filename.toLowerCase().split('.').pop() ?? ''
  if (ext === 'pdf') return 'application/pdf'
  if (ext === 'png') return 'image/png'
  if (ext === 'gif') return 'image/gif'
  if (ext === 'webp') return 'image/webp'
  return 'image/jpeg'
}

/**
 * La lista con el archivo recién subido. El Node memoiza el listado 10 s (`memoizedlistGSBucketFolder`),
 * así que volver a pedirlo justo después de subir puede devolver la lista sin el archivo.
 */
export function withUploadedFile(files: string[] | undefined, filename: string): string[] {
  const list = files ?? []
  return list.includes(filename) ? list : [...list, filename]
}

/** La medida final: achica por el lado más largo, sin deformar; una imagen más chica queda igual. */
export function reducedSize(width: number, height: number, max: Pick<ImageReduction, 'maxWidth' | 'maxHeight'>) {
  let w = width
  let h = height
  if (w > h) {
    if (w > max.maxWidth) {
      h *= max.maxWidth / w
      w = max.maxWidth
    }
  } else if (h > max.maxHeight) {
    w *= max.maxHeight / h
    h = max.maxHeight
  }
  return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) }
}

/** Reduce la imagen (como el `encodeImagetoBase64` de legacy) y la devuelve como data URL JPEG. */
export function imageToJpegDataUrl(file: File, reduction: ImageReduction): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read the image'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('Could not read the image'))
      img.onload = () => {
        const size = reducedSize(img.width, img.height, reduction)
        const canvas = document.createElement('canvas')
        canvas.width = size.width
        canvas.height = size.height
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          reject(new Error('Could not process the image'))
          return
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/jpeg', reduction.quality))
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}

/** El POST de la subida: la imagen reducida va como JSON `{ img }`; lo demás, como multipart `file`. */
export async function attachmentUploadInit(file: File, rules: AttachmentRules): Promise<RequestInit> {
  if (attachmentKind(file) === 'image' && rules.reduceImage) {
    const img = await imageToJpegDataUrl(file, rules.reduceImage)
    return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ img }) }
  }
  const formData = new FormData()
  formData.append('file', file, file.name)
  return { method: 'POST', body: formData }
}
