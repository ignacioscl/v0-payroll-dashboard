/**
 * El último cambio va primero, como el log de Expenses (Ignacio, 26/12/2026). El PHP los manda del más viejo al más nuevo
 * porque así calcula `age` («after previous entry»), que sigue valiendo: es contra el cambio anterior, ahora abajo.
 */
export function newestLogFirst<T>(entries: readonly T[]): T[] {
  return [...entries].reverse()
}
