'use client'

import { useCallback } from 'react'
import {
  useForm,
  type FieldErrors,
  type FieldValues,
  type Path,
  type SubmitHandler,
  type UseFormProps,
  type UseFormReturn,
} from 'react-hook-form'

/**
 * Formulario común de Pro: al enviar con un campo con error, la pantalla va al PRIMER campo con
 * problema (en el orden del DOM), queda a la vista y recibe el foco. Vale también para los errores
 * que devuelve el backend (`validationErrors[{ field, message }]`) y para los botones fuera del
 * `<form>` (un `<button form="id">` dispara el mismo submit).
 *
 * Cómo encuentra el campo: `[name="path"]` (inputs de RHF) o `[data-field="path"]` (combos, tiles y
 * cualquier control que no sea un input nativo; el atributo va en el contenedor o en el trigger).
 * Regla global «Todo form lleva la pantalla al campo que falta» (Ignacio, 31/10/2026).
 */

function flattenErrorPaths(errors: FieldErrors, prefix = ''): string[] {
  const out: string[] = []
  for (const [key, value] of Object.entries(errors)) {
    if (!value) continue
    const path = prefix ? `${prefix}.${key}` : key
    const v = value as { message?: unknown; type?: unknown; ref?: unknown }
    if (typeof v.message === 'string' || v.ref !== undefined || typeof v.type === 'string') {
      out.push(path)
    }
    if (typeof value === 'object' && !('ref' in v && v.ref)) {
      // Nested object / array of errors (e.g. branches.12.percentage).
      const nested = value as unknown as FieldErrors
      const children = flattenErrorPaths(nested, path).filter((p) => p !== path)
      out.push(...children)
    }
  }
  return out
}

/** Reintentos del foco mientras el campo sigue apagado (el form termina de grabar): 40 × 50 ms = 2 s. */
const FOCUS_RETRIES = 40
const FOCUS_RETRY_MS = 50

const FOCUSABLE ='input, select, textarea, button, [tabindex]:not([tabindex="-1"]), [role="combobox"]'

function findFieldElement(path: string, root: ParentNode): HTMLElement | null {
  // `:not(meta)`: un campo «description» encontraba primero el `<meta name="description">` del head.
  const selector = `[name="${CSS.escape(path)}"]:not(meta), [data-field="${CSS.escape(path)}"]`
  const el = root.querySelector<HTMLElement>(selector)
  if (!el) return null
  if (el.matches(FOCUSABLE) && !el.matches('[disabled]')) return el
  return el.querySelector<HTMLElement>(FOCUSABLE) ?? el
}

/** Lleva la pantalla al primer campo con error (orden del DOM) y le da el foco. */
export function focusFirstInvalidField(errors: FieldErrors, root: ParentNode = document): boolean {
  if (typeof document === 'undefined') return false
  const paths = flattenErrorPaths(errors)
  if (paths.length === 0) return false
  const candidates = paths
    .map((p) => findFieldElement(p, root))
    .filter((el): el is HTMLElement => el !== null)
  if (candidates.length === 0) return false
  // Primer campo en el orden del DOM, no en el orden de los errores.
  const first = candidates.reduce((a, b) =>
    a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING ? b : a,
  )
  // En el frame siguiente, con los mensajes de error ya pintados, y sin animación: un scroll suave que
  // arranca antes de que aparezcan los mensajes termina corrido y deja el campo fuera de la pantalla
  // (e2e de Expenses en celular, 12/11/2026).
  // Un form que apaga sus campos mientras graba los vuelve a prender recién cuando termina el pedido: un campo apagado no
  // recibe el foco, así que se reintenta hasta que se prende (28/11/2026: el error del servidor no llegaba al campo).
  const focusWhenEnabled = (triesLeft: number) => {
    if (first.matches(':disabled') && triesLeft > 0) {
      window.setTimeout(() => focusWhenEnabled(triesLeft - 1), FOCUS_RETRY_MS)
      return
    }
    first.scrollIntoView({ block: 'center' })
    // Después del scroll, así el foco no lo pisa (`preventScroll` mantiene el centrado).
    first.focus({ preventScroll: true })
    if (!first.matches(FOCUSABLE)) first.setAttribute('tabindex', '-1')
  }
  window.setTimeout(() => focusWhenEnabled(FOCUS_RETRIES), 0)
  return true
}

/**
 * Para los formularios hechos a mano (sin react-hook-form): los errores en forma `{ campo: 'texto' }` (vacío o
 * ausente = sin error). Cada control lleva `name` o `data-field` con ese nombre y el texto va bajo el campo
 * (`FieldMessage`). Devuelve true si había algún error.
 */
export function focusFirstFieldError(
  errors: Partial<Record<string, string | null | undefined>>,
  root: ParentNode = document,
): boolean {
  const asFieldErrors: FieldErrors = {}
  let any = false
  for (const [field, message] of Object.entries(errors)) {
    if (!message) continue
    asFieldErrors[field] = { type: 'manual', message }
    any = true
  }
  if (!any) return false
  if (!focusFirstInvalidField(asFieldErrors, root) && process.env.NODE_ENV !== 'production') {
    console.error('Form error on a field that is not on screen:', Object.keys(asFieldErrors), errors)
  }
  return true
}

export interface ServerValidationError {
  field: string
  message: string
}

export interface UseFormWithFocusReturn<T extends FieldValues> {
  form: UseFormReturn<T>
  /** `form.handleSubmit` con el `onInvalid` que enfoca el primer campo con error. */
  handleSubmit: (onValid: SubmitHandler<T>) => (e?: React.BaseSyntheticEvent) => Promise<void>
  /**
   * Asigna los errores del backend a sus campos (`setError`) y enfoca el primero. Devuelve true si
   * había errores de campo; false para que quien llama muestre el mensaje general (toast).
   */
  applyServerErrors: (errors: ServerValidationError[] | undefined, mapField?: (f: string) => string) => boolean
}

export function useFormWithFocus<T extends FieldValues>(props: UseFormProps<T>): UseFormWithFocusReturn<T> {
  // `shouldFocusError: false`: el foco propio de RHF corre después de `onInvalid` y se lleva el foco al
  // primer input registrado con ref, salteando los combos (Company vacío → foco en Total amount).
  const form = useForm<T>({ ...props, shouldFocusError: false })

  const handleSubmit = useCallback(
    (onValid: SubmitHandler<T>) =>
      form.handleSubmit(onValid, (errors) => {
        // Un error sin campo en pantalla deja Save mudo: que se vea en la consola al desarrollar.
        if (!focusFirstInvalidField(errors) && process.env.NODE_ENV !== 'production') {
          console.error('Form error on a field that is not on screen:', Object.keys(errors), errors)
        }
      }),
    [form],
  )

  const applyServerErrors = useCallback(
    (errors: ServerValidationError[] | undefined, mapField?: (f: string) => string) => {
      if (!errors || errors.length === 0) return false
      // Los campos marcados, armados acá: `form.formState.errors` dentro del `setTimeout` puede ser todavía el de antes
      // del `setError` (React no volvió a dibujar) y entonces no se enfocaba nada (28/11/2026, Check # repetido en
      // Reconciliations: el error aparecía bajo el campo y el foco quedaba en el modal).
      const applied: FieldErrors = {}
      for (const err of errors) {
        const field = (mapField ? mapField(err.field) : err.field) as Path<T>
        if (!field) continue
        form.setError(field, { type: 'server', message: err.message })
        applied[field] = { type: 'server', message: err.message }
      }
      if (Object.keys(applied).length === 0) return false
      // Enfocar en el siguiente frame, con el DOM pintado.
      window.setTimeout(() => focusFirstInvalidField(applied), 0)
      return true
    },
    [form],
  )

  return { form, handleSubmit, applyServerErrors }
}
