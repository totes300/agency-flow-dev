"use client"

import { useRef, useState } from "react"
import { useMutation } from "convex/react"
import { flushSync } from "react-dom"

import { useCurrencyRates, type CurrencyRates } from "@/components/currency/use-currency-rates"
import { AmountInput } from "@/components/ui/amount-input"
import { Button } from "@/components/ui/button"
import { FormModalView } from "@/components/ui/form-modal"
import { FormPanel, FormPanelRow, FormSection } from "@/components/ui/form-panel"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { UserAvatar } from "@/components/user-avatar"
import { api } from "@/convex/_generated/api"
import type { Currency } from "@/convex/lib/constants"
import { formatAmount, readAmount } from "@/lib/amount-input"
import { getCurrencySymbol } from "@/lib/format"
import { extractErrorMessage } from "@/lib/toast-helpers"

type RatesViewProps = {
  currency: Currency
  /** The rates are saved, or there was nothing to save. */
  onDone: () => void
  /** Back to the view it was opened from. Left out, the view stands alone and Cancel closes the dialog. */
  onBack?: () => void
}

/**
 * The workspace's rates in one currency: what an hour of each person costs and
 * what each kind of work is charged at. A view of a `FormModal surface="sheet"`.
 */
export function RatesView(props: RatesViewProps) {
  const { rates } = useCurrencyRates(props.currency)
  const [waited] = useState(!rates)
  if (!rates) return <RatesLoading {...props} />
  // It slid in once already, as the loading one.
  return <RatesForm {...props} rates={rates} isNew={!waited} />
}

const shell = ({ currency, onBack }: RatesViewProps) =>
  ({
    title: `${currency} rates`,
    onBack,
    onCancel: onBack,
    submitLabel: "Save rates",
    enter: onBack ? "forward" : undefined,
  }) as const

const TEAM = { title: "Team", description: "What an hour costs you" }
const WORK = { title: "Work", description: "What clients pay for an hour" }

function RatesLoading(props: RatesViewProps) {
  return (
    <FormModalView key="loading" {...shell(props)} onSubmit={() => {}} submitDisabled>
      {[TEAM, WORK].map((section) => (
        <FormSection key={section.title} {...section}>
          <FormPanel aria-busy>
            {[0, 1, 2].map((row) => (
              <FormPanelRow key={row}>
                <Skeleton className="h-4 w-28" />
                <Skeleton className="ml-auto h-8.5 w-28 rounded-lg sm:w-33" />
              </FormPanelRow>
            ))}
          </FormPanel>
        </FormSection>
      ))}
    </FormModalView>
  )
}

type Row = { id: string; name: string; saved: number | null; reference: number | null; fallback: number | undefined }

const isEmpty = (text: string | undefined) => !text?.trim()

function RatesForm({ rates, isNew, ...props }: RatesViewProps & { rates: CurrencyRates; isNew: boolean }) {
  const { currency, onDone } = props
  const save = useMutation(api.currencyRates.save)
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const submit = useRef<HTMLButtonElement>(null)

  const people = rates.people.map((person) => ({
    id: `rate-${person.userId}`,
    userId: person.userId,
    name: person.name,
    imageUrl: person.imageUrl,
    saved: person.costRate,
    reference: person.reference,
    fallback: rates.fallback?.costRate,
  }))
  const work = rates.work.map((category) => ({
    id: `rate-${category.workCategoryId}`,
    workCategoryId: category.workCategoryId,
    name: category.name,
    saved: category.billRate,
    reference: category.reference,
    fallback: rates.fallback?.billRate,
  }))
  const rows: Row[] = [...people, ...work]

  const textOf = (row: Row) => typed[row.id] ?? (row.saved === null ? "" : formatAmount(row.saved))
  // A field emptied a moment ago still has its rate: it comes back when the field is left.
  const isSet = (row: Row) =>
    isEmpty(textOf(row)) ? row.saved !== null || row.fallback !== undefined : readAmount(textOf(row)) !== null
  /** The number to save: null for what is empty, as it was, or not a number. */
  const changeOf = (row: Row) => {
    const amount = readAmount(typed[row.id] ?? "")
    return amount === null || (row.saved !== null && formatAmount(row.saved) === formatAmount(amount)) ? null : amount
  }

  const [firstEmpty] = useState(() => (rows.find((row) => isEmpty(textOf(row))) ?? rows[0])?.id)
  const example = work.find((row) => !isEmpty(textOf(row)) && readAmount(textOf(row)) !== null)
  const exampleAmount = example ? readAmount(textOf(example)) : null
  const canFill = exampleAmount !== null && work.some((row) => isEmpty(textOf(row)))

  function type(row: Row, text: string) {
    setTyped((before) => ({ ...before, [row.id]: text }))
    if (refused.has(row.id)) setRefused(new Set([...refused].filter((id) => id !== row.id)))
  }

  function leave(row: Row) {
    if (row.saved === null || !isEmpty(textOf(row))) return
    setTyped((before) => Object.fromEntries(Object.entries(before).filter(([id]) => id !== row.id)))
  }

  function fill() {
    if (exampleAmount === null) return
    const text = formatAmount(exampleAmount)
    const added = work.filter((row) => isEmpty(textOf(row))).map((row) => [row.id, text])
    setTyped((before) => ({ ...before, ...Object.fromEntries(added) }))
    // The button is gone once there is nothing left to fill.
    submit.current?.focus()
  }

  async function handleSave() {
    const wrong = rows.filter((row) => !isEmpty(textOf(row)) && readAmount(textOf(row)) === null)
    flushSync(() => {
      setError("")
      setRefused(new Set(wrong.map((row) => row.id)))
    })
    if (wrong.length > 0) {
      document.getElementById(wrong[0].id)?.focus()
      return
    }
    const changes = {
      people: people.flatMap((row) => {
        const costRate = changeOf(row)
        return costRate === null ? [] : [{ userId: row.userId, costRate }]
      }),
      work: work.flatMap((row) => {
        const billRate = changeOf(row)
        return billRate === null ? [] : [{ workCategoryId: row.workCategoryId, billRate }]
      }),
    }
    if (changes.people.length + changes.work.length === 0) return onDone()

    setSaving(true)
    try {
      await save({ currency, ...changes })
      onDone()
    } catch (err) {
      setError(extractErrorMessage(err, "The rates could not be saved"))
    } finally {
      setSaving(false)
    }
  }

  const rateRow = (row: Row, face?: React.ReactNode) => (
    <FormPanelRow key={row.id} className="gap-2.5 pr-2.5 sm:gap-3 sm:pr-2.5">
      {face}
      <Label htmlFor={row.id} className="block min-w-0 flex-1 truncate leading-5 font-normal">
        {row.name}
      </Label>
      {row.reference === null ? null : (
        <span className="shrink-0 text-ui text-muted-foreground tabular-nums">
          {rates.defaultCurrency} {formatAmount(row.reference)}
        </span>
      )}
      <AmountInput
        id={row.id}
        aria-label={`${row.name}, ${currency} per hour`}
        sign={getCurrencySymbol(currency)}
        unit="/h"
        placeholder={row.fallback === undefined ? "–" : formatAmount(row.fallback)}
        value={textOf(row)}
        onValueChange={(text) => type(row, text)}
        onBlur={() => leave(row)}
        aria-invalid={refused.has(row.id) || undefined}
        autoFocus={row.id === firstEmpty}
      />
    </FormPanelRow>
  )

  return (
    <FormModalView
      key="rates"
      {...shell(props)}
      enter={isNew && props.onBack ? "forward" : undefined}
      onSubmit={handleSave}
      submitRef={submit}
      busy={saving}
      error={error}
      note={`${rows.filter(isSet).length} of ${rows.length} set`}
    >
      {people.length > 0 ? (
        <FormSection {...TEAM}>
          <FormPanel>
            {people.map((row) =>
              rateRow(
                row,
                <span aria-hidden className="flex">
                  <UserAvatar name={row.name} imageUrl={row.imageUrl} size="sm" />
                </span>,
              ),
            )}
          </FormPanel>
        </FormSection>
      ) : null}
      {work.length > 0 ? (
        <FormSection
          {...WORK}
          action={
            canFill ? (
              <Button type="button" variant="link" size="inline" onClick={fill}>
                Use {formatAmount(exampleAmount)} for all
              </Button>
            ) : null
          }
          hint={`Used for every client billed in ${currency}. A project can still have its own prices.`}
        >
          <FormPanel>{work.map((row) => rateRow(row))}</FormPanel>
        </FormSection>
      ) : null}
    </FormModalView>
  )
}
