"use client"

import { useEffect, useState } from "react"
import { PickerField } from "@/components/onboarding/picker-field"
import { FieldPair, PrimaryButton, StepActions, StepBody, StepHeading } from "@/components/onboarding/step-layout"
import type { Setup } from "@/components/onboarding/use-onboarding"
import { fieldId } from "@/components/onboarding/use-onboarding-form"
import { FloatingField } from "@/components/ui/floating-field"
import { getCurrencySymbol } from "@/lib/format"
import { currencyName, searchCurrencies } from "@/lib/onboarding/currencies"
import { changeCurrency } from "@/lib/onboarding/form"
import { searchTimezones, timeIn, timezoneCity } from "@/lib/onboarding/timezones"

export function StepAgency({ setup }: { setup: Setup }) {
  const { fields } = setup
  return (
    <>
      <StepHeading step={1} title="Set up your agency">
        This is the name your clients see on invoices.
      </StepHeading>
      <StepBody>
        <FloatingField
          {...fields.field("companyName")}
          label="Company name"
          placeholder="Acme Studio"
          autoComplete="organization"
          maxLength={200}
        />
        <FieldPair className="max-[921px]:grid-cols-1">
          <CurrencyField setup={setup} />
          <TimezoneField setup={setup} />
        </FieldPair>
        <StepActions error={setup.saveError}>
          <PrimaryButton>Continue</PrimaryButton>
        </StepActions>
      </StepBody>
    </>
  )
}

function CurrencyField({ setup: { fields, cue } }: { setup: Setup }) {
  const { currency } = fields.form
  return (
    <div {...fields.around("currency")} className="min-w-0">
      <PickerField
        id={fieldId("currency")}
        label="Currency"
        value={currency}
        error={fields.errors.currency}
        searchLabel="Search currencies"
        search={searchCurrencies}
        defaultOpen={cue?.to === "currency"}
        onSelect={(next) => fields.edit((form) => changeCurrency(form, next), ["currency"])}
        renderOption={(option) => (
          <>
            <span className="w-7 shrink-0 text-center text-ui font-medium text-muted-foreground group-data-[checked=true]/command-item:text-primary">
              {getCurrencySymbol(option)}
            </span>
            <span className="flex-1 truncate">{currencyName(option)}</span>
            <span className="text-ui font-normal text-muted-foreground">{option}</span>
          </>
        )}
      >
        <span className="truncate">{currencyName(currency)}</span>
      </PickerField>
    </div>
  )
}

const MINUTE = 60_000

function TimezoneField({ setup: { fields } }: { setup: Setup }) {
  const { timezone } = fields.form
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), MINUTE / 4)
    return () => clearInterval(interval)
  }, [])

  return (
    <div {...fields.around("timezone")} className="min-w-0">
      <PickerField
        id={fieldId("timezone")}
        label="Timezone"
        value={timezone}
        error={fields.errors.timezone}
        align="end"
        searchLabel="Search cities"
        search={(query) => searchTimezones(query, timezone)}
        onSelect={(next) => fields.edit((form) => ({ ...form, timezone: next }), ["timezone"])}
        renderOption={(option) => (
          <>
            <span className="flex-1 truncate">{timezoneCity(option)}</span>
            <span className="text-ui font-normal text-muted-foreground tabular-nums">{timeIn(option, now)}</span>
          </>
        )}
      >
        <span className="truncate">{timezoneCity(timezone)}</span>
        <span className="shrink-0 text-ui text-muted-foreground tabular-nums">{timeIn(timezone, now)}</span>
      </PickerField>
    </div>
  )
}
