import type { WorkOrderService } from '@/lib/srs-work-orders-api'

/**
 * Lo puro de las ventanas de consulta de una WO (plans/plan-wo-v0-e1-lista, T9): el texto del historial, el croquis de
 * daños y el auto de una repetición. Con su test (`wo-windows.test.ts`).
 */

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#039;': "'", '&nbsp;': ' ' }

/**
 * La columna Change del historial llega con HTML de legacy (`<b>`, `<br>`…). Se muestra **como texto**: los saltos de
 * `<br>` pasan a renglones, las demás etiquetas se quitan y las entidades comunes se leen. Nunca se inserta como HTML.
 */
export function woLogChangeText(html: string | null | undefined): string {
  return (html ?? '')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#0?39|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line, i, lines) => line !== '' || (i > 0 && lines[i - 1] !== ''))
    .join('\n')
    .trim()
}

export const WO_DAMAGE_ROWS = 14
export const WO_DAMAGE_COLS = 8

/**
 * El croquis de daños (`INVOICE.damage`): un JSON con una matriz de 14 filas × 8 columnas de `true` / `false`. Devuelve
 * los 112 cuadros en orden de lectura (fila por fila). Nulo, el texto `'null'` o algo que no es esa matriz: todo en
 * falso, como legacy.
 */
export function parseWoDamage(damage: string | null | undefined): boolean[] {
  const cells = Array.from({ length: WO_DAMAGE_ROWS * WO_DAMAGE_COLS }, () => false)
  if (!damage) return cells
  let matrix: unknown
  try {
    matrix = JSON.parse(damage)
  } catch {
    return cells
  }
  if (!Array.isArray(matrix)) return cells
  for (let row = 0; row < WO_DAMAGE_ROWS; row += 1) {
    const line: unknown = matrix[row]
    if (!Array.isArray(line)) continue
    for (let col = 0; col < WO_DAMAGE_COLS; col += 1) {
      const value: unknown = line[col]
      cells[row * WO_DAMAGE_COLS + col] = value === true || value === 1 || value === 'true'
    }
  }
  return cells
}

/** El auto de una repetición, como en la maqueta: `2025 Honda Accord · VIN` (y el color si hay). */
export function woRepetitionCar(r: { vin: string; carYear: number | null; carMake: string; carModel: string; carColor: string | null }): string {
  const car = [r.carYear, r.carMake, r.carModel, r.carColor].filter((part) => part !== null && String(part).trim() !== '').join(' ')
  return [car, r.vin].filter(Boolean).join(' · ')
}

/** Los servicios de una repetición en un renglón: el nombre de cada uno, como lo arma la base. */
export function woServicesLine(services: readonly Pick<WorkOrderService, 'name'>[]): string {
  return services.map((s) => s.name).join(', ')
}
