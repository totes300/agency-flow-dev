"use client"

import { useState, useRef, useEffect } from "react"
import { useQuery, useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import { SettingsSection } from "@/components/settings/settings-section"
import { Button } from "@/components/ui/button"
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Skeleton } from "@/components/ui/skeleton"
import { extractErrorMessage } from "@/lib/toast-helpers"
import { CURRENCIES, ROUNDING_OPTIONS } from "@/convex/lib/constants"
import type { Currency, RoundingMinutes } from "@/convex/lib/constants"
import { COMMON_TIMEZONES, ROUNDING_LABELS } from "@/lib/display-constants"

function SettingsGeneralSkeleton() {
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-1">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-4 w-64" />
      </div>
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-9 w-full max-w-xs" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-9 w-24" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24" />
          <div className="flex flex-col gap-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-5 w-48" />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-3 w-72" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-44" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-3 w-72" />
        </div>
      </div>
    </div>
  )
}

function SettingsGeneralForm({
  initialCurrency,
  initialTimezone,
  initialRounding,
  initialPaymentInstructions,
  initialInvoiceMessageTemplate,
}: {
  initialCurrency: Currency
  initialTimezone: string
  initialRounding: RoundingMinutes
  initialPaymentInstructions: string
  initialInvoiceMessageTemplate: string
}) {
  const updateSettings = useMutation(api.orgSettings.update)

  const [currency, setCurrency] = useState<Currency>(initialCurrency)
  const [timezone, setTimezone] = useState(initialTimezone)
  const [rounding, setRounding] = useState<RoundingMinutes>(initialRounding)
  const [paymentInstructions, setPaymentInstructions] = useState(initialPaymentInstructions)
  const [invoiceMessageTemplate, setInvoiceMessageTemplate] = useState(initialInvoiceMessageTemplate)
  const [isSaving, setIsSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState("")
  // The setup of a workspace offers every timezone, this list only the common ones.
  const timezones: readonly string[] = (COMMON_TIMEZONES as readonly string[]).includes(initialTimezone)
    ? COMMON_TIMEZONES
    : [initialTimezone, ...COMMON_TIMEZONES]
  const savedTimerRef = useRef<ReturnType<typeof setTimeout>>(null)

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) {
        clearTimeout(savedTimerRef.current)
      }
    }
  }, [])

  const hasChanges =
    currency !== initialCurrency ||
    timezone !== initialTimezone ||
    rounding !== initialRounding ||
    paymentInstructions !== initialPaymentInstructions ||
    invoiceMessageTemplate !== initialInvoiceMessageTemplate

  async function handleSave() {
    setIsSaving(true)
    setSaved(false)
    setError("")
    try {
      // Send only changed template fields. Empty strings are passed through —
      // the server interprets "" as "clear" and stores the field as undefined.
      const patch: {
        defaultCurrency: Currency
        timezone: string
        roundingMinutes: RoundingMinutes
        paymentInstructions?: string
        invoiceMessageTemplate?: string
      } = {
        defaultCurrency: currency,
        timezone,
        roundingMinutes: rounding,
      }
      if (paymentInstructions !== initialPaymentInstructions) {
        patch.paymentInstructions = paymentInstructions
      }
      if (invoiceMessageTemplate !== initialInvoiceMessageTemplate) {
        patch.invoiceMessageTemplate = invoiceMessageTemplate
      }
      await updateSettings(patch)
      setSaved(true)
      savedTimerRef.current = setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      setError(extractErrorMessage(err, "Something went wrong"))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <SettingsSection
      title="General"
      description="Default settings for your organization. These apply to new projects unless overridden."
    >
      <FieldGroup className="gap-6">
        <Field orientation="horizontal">
          <FieldLabel htmlFor="settings-timezone">Timezone</FieldLabel>
          <Select value={timezone} onValueChange={setTimezone}>
            <SelectTrigger id="settings-timezone" className="max-w-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {timezones.map((tz) => (
                  <SelectItem key={tz} value={tz}>
                    {tz.replace(/_/g, " ")}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>

        <Field orientation="horizontal">
          <FieldLabel htmlFor="settings-currency">Default currency</FieldLabel>
          <Select value={currency} onValueChange={(v) => setCurrency(v as Currency)}>
            <SelectTrigger id="settings-currency" className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {CURRENCIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>

        <Field orientation="horizontal" className="gap-8">
          <FieldContent>
            <FieldTitle id="settings-rounding">Invoice rounding</FieldTitle>
            <FieldDescription>
              New invoices round each line&apos;s time up to this increment.
              Timesheets always keep exact time.
            </FieldDescription>
          </FieldContent>
          <RadioGroup
            aria-labelledby="settings-rounding"
            value={String(rounding)}
            onValueChange={(v) => setRounding(Number(v) as RoundingMinutes)}
            className="w-fit shrink-0"
          >
            {ROUNDING_OPTIONS.map((opt) => (
              <div key={opt} className="flex items-center gap-2">
                <RadioGroupItem value={String(opt)} id={`settings-rounding-${opt}`} />
                <FieldLabel htmlFor={`settings-rounding-${opt}`} className="font-normal">
                  {ROUNDING_LABELS[opt]}
                </FieldLabel>
              </div>
            ))}
          </RadioGroup>
        </Field>

        <Field>
          <FieldLabel htmlFor="settings-payment-instructions">Payment instructions</FieldLabel>
          <Textarea
            id="settings-payment-instructions"
            value={paymentInstructions}
            onChange={(e) => setPaymentInstructions(e.target.value)}
            rows={4}
            placeholder="IBAN, Stripe link, payment terms…"
          />
          <FieldDescription>
            Renders on every invoice document. IBAN, Stripe link, terms, etc.
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="settings-invoice-message-template">Default message to client</FieldLabel>
          <Textarea
            id="settings-invoice-message-template"
            value={invoiceMessageTemplate}
            onChange={(e) => setInvoiceMessageTemplate(e.target.value)}
            rows={4}
            placeholder="Thanks for the work this month — full breakdown below."
          />
          <FieldDescription>
            Seeded into every new invoice&rsquo;s message block. You can edit per-invoice.
          </FieldDescription>
        </Field>

      </FieldGroup>

      {error && (
        <p className="text-sm text-destructive">{error}</p>
      )}

      <div className="flex items-center gap-3 border-t pt-6">
        <Button onClick={handleSave} disabled={!hasChanges || isSaving}>
          {isSaving ? "Saving..." : "Save changes"}
        </Button>
        {saved && (
          <span className="text-sm text-muted-foreground">Saved</span>
        )}
      </div>
    </SettingsSection>
  )
}

export function SettingsGeneral() {
  const settings = useQuery(api.orgSettings.get)

  if (!settings) return <SettingsGeneralSkeleton />

  return (
    <SettingsGeneralForm
      key={settings._id}
      initialCurrency={settings.defaultCurrency as Currency}
      initialTimezone={settings.timezone}
      initialRounding={settings.roundingMinutes as RoundingMinutes}
      initialPaymentInstructions={settings.paymentInstructions ?? ""}
      initialInvoiceMessageTemplate={settings.invoiceMessageTemplate ?? ""}
    />
  )
}
