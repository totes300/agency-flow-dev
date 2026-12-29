"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { CURRENCIES, type Currency } from "@/convex/lib/constants"
import {
  rateTexts,
  readRates,
  type DefaultRates,
  type RateField,
  type RateTexts,
} from "@/components/settings/default-rates-form"
import { SettingsSection } from "@/components/settings/settings-section"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { extractErrorMessage } from "@/lib/toast-helpers"

const RATE_FIELDS: { field: RateField; label: string }[] = [
  { field: "billRate", label: "You charge" },
  { field: "costRate", label: "It costs you" },
]
const idOf = (field: RateField) => `settings-default-${field}`

function DefaultRatesForm({ initial, workspaceCurrency }: { initial: DefaultRates | null; workspaceCurrency: Currency }) {
  const updateSettings = useMutation(api.orgSettings.update)
  const [currency, setCurrency] = useState<Currency>(initial?.currency ?? workspaceCurrency)
  const [texts, setTexts] = useState<RateTexts>(() => rateTexts(initial))
  const [errors, setErrors] = useState<Partial<RateTexts>>({})
  const [isSaving, setIsSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState("")
  const savedTimerRef = useRef<ReturnType<typeof setTimeout>>(null)

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current)
    }
  }, [])

  const savedTexts = rateTexts(initial)
  const isEmpty = !texts.billRate.trim() && !texts.costRate.trim()
  const isSavedCurrency = currency === initial?.currency
  // Another currency alone, with no amount yet, is nothing to save.
  const hasChanges = isEmpty
    ? isSavedCurrency
    : !isSavedCurrency || texts.billRate !== savedTexts.billRate || texts.costRate !== savedTexts.costRate

  /** 80 euros are not 80 forints: another currency asks for its own amounts. */
  function handleCurrency(next: Currency) {
    setCurrency(next)
    setTexts(rateTexts(next === initial?.currency ? initial : null))
    setErrors({})
  }

  function handleType(field: RateField, value: string) {
    setTexts((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!hasChanges || isSaving) return
    setSaved(false)
    setError("")
    const read = readRates(texts, currency)
    if ("errors" in read) {
      setErrors(read.errors)
      document.getElementById(idOf(read.errors.billRate ? "billRate" : "costRate"))?.focus()
      return
    }
    setErrors({})
    setIsSaving(true)
    try {
      await updateSettings({ defaultRates: read.rates })
      // "80,00" was read as 80: show what was saved.
      setTexts(rateTexts(read.rates))
      setSaved(true)
      savedTimerRef.current = setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      setError(extractErrorMessage(err, "Something went wrong"))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
      <FieldGroup className="gap-6">
        <Field orientation="horizontal">
          <FieldLabel htmlFor="settings-default-currency">Currency</FieldLabel>
          <Select value={currency} onValueChange={(v) => handleCurrency(v as Currency)}>
            <SelectTrigger id="settings-default-currency" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {CURRENCIES.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>

        {RATE_FIELDS.map(({ field, label }) => (
          <Field key={field} orientation="horizontal" data-invalid={errors[field] !== undefined}>
            {/* As tall as the field, so a message under it does not move the label. */}
            <FieldLabel htmlFor={idOf(field)} className="h-10 items-center self-start">{label}</FieldLabel>
            <div className="flex w-40 shrink-0 flex-col gap-1">
              <InputGroup>
                <InputGroupInput
                  id={idOf(field)}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.00"
                  value={texts[field]}
                  onChange={(e) => handleType(field, e.target.value)}
                  aria-invalid={errors[field] !== undefined}
                  aria-describedby={errors[field] ? `${idOf(field)}-error` : undefined}
                />
                <InputGroupAddon align="inline-end">{currency} / h</InputGroupAddon>
              </InputGroup>
              <FieldError id={`${idOf(field)}-error`} className="text-xs">{errors[field]}</FieldError>
            </div>
          </Field>
        ))}
      </FieldGroup>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <div className="flex items-center gap-3 border-t pt-6">
        <Button type="submit" disabled={!hasChanges || isSaving}>
          {isSaving ? "Saving..." : "Save changes"}
        </Button>
        {saved && <span role="status" className="text-sm text-muted-foreground">Saved</span>}
      </div>
    </form>
  )
}

/** The workspace's hourly price and cost, used where nothing closer is set (docs/prd-onboarding.md, "Default rates"). */
export function SettingsDefaultRates() {
  const settings = useQuery(api.orgSettings.get, {})

  return (
    <SettingsSection
      title="Default rates"
      description="Used when a category or a person has no rate of its own, and only for projects in this currency. Time already logged keeps its rate. Leave both amounts empty for no default."
    >
      {settings ? (
        <DefaultRatesForm
          key={settings._id}
          initial={settings.defaultRates ?? null}
          workspaceCurrency={settings.defaultCurrency as Currency}
        />
      ) : (
        <div className="flex flex-col gap-6">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      )}
    </SettingsSection>
  )
}
