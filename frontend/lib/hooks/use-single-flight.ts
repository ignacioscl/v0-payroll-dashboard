'use client'

import * as React from 'react'

/**
 * Un solo pedido por clic: una guarda sincrónica, además del botón deshabilitado (que llega un render tarde). Sin
 * ella, en WO to be Billed el segundo pedido espera el candado del servidor y vuelve con «There is nothing to invoice»
 * después del éxito del primero. `run` devuelve `undefined` si ya había uno en curso.
 */
export function useSingleFlight() {
  const busy = React.useRef(false)
  return React.useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (busy.current) return undefined
    busy.current = true
    try {
      return await fn()
    } finally {
      busy.current = false
    }
  }, [])
}
