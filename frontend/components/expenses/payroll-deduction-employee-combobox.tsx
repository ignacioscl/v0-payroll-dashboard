'use client'

import * as React from 'react'
import { useQuery } from '@tanstack/react-query'

import { EmployeeCombobox } from '@/components/ttk/employee-combobox'
import type { TtkEmployeeOption } from '@/hooks/use-ttk-employee-search'
import { isRealYmd } from '@/lib/expenses/expense-rules'
import { fetchPayrollDeductionEmployees } from '@/lib/srs-expenses-api'

interface PayrollDeductionEmployeeComboboxProps {
  value: TtkEmployeeOption | null
  onChange: (value: TtkEmployeeOption | null) => void
  /** El dealer del descuento (string, como `DealerOption.id`); vacío = «Pick a dealer first.». */
  idDealer: string
  /** La fecha del descuento (YYYY-MM-DD): decide la quincena. */
  ticketDate: string
  disabled?: boolean
  placeholder?: string
  dataField?: string
}

/**
 * Combo «Employee» del Payroll deduction (plans/plan-expense-payroll-descuento, regla 6): el `EmployeeCombobox` de
 * siempre, con la foto, con los asignados al dealer y los que cobran en él en la quincena de la fecha. La lista viene
 * entera del Nest; se filtra por el texto acá.
 */
export function PayrollDeductionEmployeeCombobox({
  value,
  onChange,
  idDealer,
  ticketDate,
  disabled,
  placeholder,
  dataField,
}: PayrollDeductionEmployeeComboboxProps) {
  const [term, setTerm] = React.useState('')
  const dealerId = Number(idDealer)
  const ready = dealerId > 0 && isRealYmd(ticketDate)
  const query = useQuery<TtkEmployeeOption[]>({
    queryKey: ['payroll-deduction-employees', dealerId, ticketDate],
    queryFn: async () =>
      (await fetchPayrollDeductionEmployees(dealerId, ticketDate)).map((e) => ({
        id: e.id,
        nombre: e.name,
        thumbnailUuid: e.thumbnailUuid,
        logoImg: e.logoImg,
      })),
    enabled: ready && !disabled,
    staleTime: 30_000,
  })
  const needle = term.trim().toLowerCase()
  const employees = React.useMemo(
    () => (query.data ?? []).filter((e) => !needle || e.nombre.toLowerCase().includes(needle)),
    [query.data, needle],
  )

  return (
    <div data-field={dataField} className="min-w-0">
      <EmployeeCombobox
        value={value}
        onChange={onChange}
        searchTerm={term}
        onSearchTermChange={setTerm}
        employees={ready ? employees : undefined}
        isLoading={query.isFetching}
        disabled={disabled}
        placeholder={placeholder}
        dealerSelected={dealerId > 0}
        minSearchChars={0}
      />
    </div>
  )
}
