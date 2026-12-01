'use client'

import * as React from 'react'
import { Loader2, Plus, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cleanWoNumber } from '@/lib/invoice-advanced-filters'
import { useTranslation } from '@/lib/i18n/locale-context'

interface WoNumberFilterProps {
  value: string[]
  onChange: (value: string[]) => void
  disabled?: boolean
  /**
   * Revisa que la WO exista para lo que mira la pantalla antes de agregarla: devuelve el mensaje si no sirve, o `null`.
   * Cada pantalla pasa la suya (Invoices: que alguna invoice la tenga; Reconciliations: que tenga líneas abiertas).
   */
  validate?: (wo: string) => Promise<string | null>
  /** Para el `id` del campo (dos filtros en la misma página no comparten id). */
  idPrefix?: string
}

/**
 * Filtro de WO de a una (pedido de Ignacio, 29/11/2026, en lugar del cuadro de texto libre «Multiple work orders»):
 * se escribe una WO y se agrega con Enter o con el botón «+»; queda como etiqueta con su X. No entra una repetida
 * (sin importar mayúsculas), ni una con espacios o comas (de a una), ni una que la pantalla no encuentra. El error va
 * debajo del campo y el foco queda en el campo.
 */
export function WoNumberFilter({ value, onChange, disabled, validate, idPrefix = 'wo-filter' }: WoNumberFilterProps) {
  const { t } = useTranslation()
  const [input, setInput] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const [checking, setChecking] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const inputId = `${idPrefix}-input`
  const errorId = `${idPrefix}-error`

  const add = async () => {
    if (checking) return
    const raw = input.trim()
    if (!raw) return
    if (/[\s,;]/.test(raw)) {
      setError(t('invoices.filterWoOneAtATime'))
      inputRef.current?.focus()
      return
    }
    const wo = cleanWoNumber(raw)
    if (!wo) return
    if (value.some((w) => w.toUpperCase() === wo.toUpperCase())) {
      setError(t('invoices.filterWoDuplicate', { wo }))
      inputRef.current?.focus()
      return
    }
    if (validate) {
      setChecking(true)
      try {
        const problem = await validate(wo)
        if (problem) {
          setError(problem)
          inputRef.current?.focus()
          return
        }
      } catch {
        setError(t('invoices.filterWoCheckFailed'))
        inputRef.current?.focus()
        return
      } finally {
        setChecking(false)
      }
    }
    onChange([...value, wo])
    setInput('')
    setError(null)
    inputRef.current?.focus()
  }

  return (
    <div className="space-y-1.5">
      <div className="flex gap-1.5">
        <Input
          ref={inputRef}
          id={inputId}
          value={input}
          onChange={(e) => {
            setInput(e.target.value)
            if (error) setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void add()
            }
          }}
          placeholder={t('invoices.filterWoPlaceholder')}
          aria-label={t('invoices.filterWoLabel')}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="h-8 text-xs"
          disabled={disabled}
          maxLength={32}
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-8 w-8 shrink-0 border-border"
              onClick={() => void add()}
              disabled={disabled || checking || !input.trim()}
              aria-label={t('invoices.filterWoAdd')}
            >
              {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('invoices.filterWoAdd')}</TooltipContent>
        </Tooltip>
      </div>

      {error ? (
        <p id={errorId} role="alert" className="text-[11px] text-destructive">
          {error}
        </p>
      ) : null}

      {value.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {value.map((wo) => (
            <span
              key={wo}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[10px] font-medium"
            >
              {wo}
              <button
                type="button"
                className="cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
                aria-label={`${t('common.clear')} ${wo}`}
                onClick={() => onChange(value.filter((w) => w !== wo))}
                disabled={disabled}
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}
