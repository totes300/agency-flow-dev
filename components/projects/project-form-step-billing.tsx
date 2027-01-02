"use client"

import { useState } from "react"
import { CalendarIcon } from "lucide-react"

import type { CurrencyRates } from "@/components/currency/use-currency-rates"
import {
  isNotAmount,
  isNotHours,
  restingHours,
  totalEstimate,
  type BillingType,
  type BillingValues,
} from "@/components/projects/project-form-values"
import { AmountInput } from "@/components/ui/amount-input"
import { Calendar } from "@/components/ui/calendar"
import { FormPanel, FormPanelButton, FormPanelRow, FormSection } from "@/components/ui/form-panel"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import type { Doc } from "@/convex/_generated/dataModel"
import type { Currency } from "@/convex/lib/constants"
import { billRateFor } from "@/convex/lib/rates"
import { formatAmount, readAmount } from "@/lib/amount-input"
import { formatCurrencyPrecise, formatHoursShort, formatTimestampDate, getCurrencySymbol } from "@/lib/format"
import { cn } from "@/lib/utils"

type StepProps = {
  currency: Currency
  values: BillingValues
  onChange: (change: Partial<BillingValues>) => void
}

type WorkCategory = Pick<Doc<"workCategories">, "_id" | "name">

/** The terms of the billing type that was chosen. */
export function ProjectFormStepBilling({
  billingType,
  rates,
  categories,
  ...step
}: StepProps & {
  billingType: BillingType
  rates: CurrencyRates | undefined
  categories: readonly WorkCategory[] | undefined
}) {
  if (billingType === "fixed") return <FixedTerms {...step} categories={categories} />
  if (billingType === "retainer") return <RetainerTerms {...step} />
  return <HourlyPrices currency={step.currency} rates={rates} />
}

function FixedTerms({
  currency,
  values,
  onChange,
  categories,
}: StepProps & { categories: readonly WorkCategory[] | undefined }) {
  const hours = totalEstimate(values.estimates)
  const price = readAmount(values.price) ?? 0
  const expectedRate = hours > 0 && price > 0 ? price / hours : null

  return (
    <>
      <BigAmount
        label="Project price"
        currency={currency}
        value={values.price}
        onValueChange={(price) => onChange({ price })}
      />
      <FormSection
        title="Estimated hours"
        description="Optional"
        hint={
          categories?.length === 0
            ? "No work categories yet. You can add estimates later."
            : "Shows the expected hourly rate, and later when the work takes longer than planned."
        }
      >
        {categories?.length === 0 ? null : (
          <FormPanel aria-busy={categories === undefined}>
            {categories === undefined
              ? [0, 1, 2].map((row) => <LoadingRow key={row} />)
              : categories.map((category) => (
                  <FormPanelRow
                    key={category._id}
                    wide
                    label={category.name}
                    htmlFor={`project-estimate-${category._id}`}
                    className="pr-2.5 sm:pr-2.5"
                  >
                    <HoursInput
                      id={`project-estimate-${category._id}`}
                      aria-label={`Hours for ${category.name}`}
                      unit="h"
                      placeholder="0"
                      value={values.estimates[category._id] ?? ""}
                      onValueChange={(text) => onChange({ estimates: { ...values.estimates, [category._id]: text } })}
                    />
                  </FormPanelRow>
                ))}
            {categories === undefined ? null : (
              <FormPanelRow className="justify-between pr-4 text-muted-foreground tabular-nums sm:pr-5">
                <span>Total {formatHoursShort(Math.round(hours * 60))}</span>
                {expectedRate === null ? null : (
                  <span>
                    Expected rate{" "}
                    <span className="font-medium text-foreground">{formatCurrencyPrecise(expectedRate, currency)}/h</span>
                  </span>
                )}
              </FormPanelRow>
            )}
          </FormPanel>
        )}
      </FormSection>
    </>
  )
}

function HourlyPrices({ currency, rates }: { currency: Currency; rates: CurrencyRates | undefined }) {
  return (
    <FormSection title="Hourly prices" hint="You can change these for this project once it’s created.">
      <FormPanel aria-busy={rates === undefined}>
        {rates === undefined ? (
          [0, 1, 2].map((row) => <LoadingRow key={row} />)
        ) : rates.work.length === 0 ? (
          <FormPanelRow className="text-muted-foreground">No work categories yet</FormPanelRow>
        ) : (
          rates.work.map((category) => {
            const price = billRateFor(category.billRate, rates.fallback)
            return (
              <FormPanelRow key={category.workCategoryId} className="justify-between pr-3 sm:pr-4">
                <span className="min-w-0 truncate">{category.name}</span>
                <span className={cn("shrink-0 tabular-nums", price === null && "text-muted-foreground")}>
                  {price === null ? "Not set" : `${currency} ${formatAmount(price)}`}
                </span>
              </FormPanelRow>
            )
          })
        )}
      </FormPanel>
    </FormSection>
  )
}

function RetainerTerms({ currency, values, onChange }: StepProps) {
  return (
    <>
      <BigAmount
        label="Monthly fee"
        currency={currency}
        value={values.monthlyFee}
        onValueChange={(monthlyFee) => onChange({ monthlyFee })}
      />
      <FormSection hint="Hours above the monthly ones are billed at the overage rate.">
        <FormPanel>
          <FormPanelRow wide label="Hours a month" htmlFor="project-monthly-hours" className="pr-2.5 sm:pr-2.5">
            <HoursInput
              id="project-monthly-hours"
              unit="h"
              placeholder="20"
              value={values.monthlyHours}
              onValueChange={(monthlyHours) => onChange({ monthlyHours })}
            />
          </FormPanelRow>
          <FormPanelRow wide label="Overage rate" htmlFor="project-overage-rate" className="pr-2.5 sm:pr-2.5">
            <AmountInput
              id="project-overage-rate"
              aria-label={`Overage rate, ${currency} per hour`}
              sign={getCurrencySymbol(currency)}
              unit="/h"
              placeholder="–"
              value={values.overageRate}
              onValueChange={(overageRate) => onChange({ overageRate })}
              aria-invalid={isNotAmount(values.overageRate) || undefined}
            />
          </FormPanelRow>
        </FormPanel>
      </FormSection>
      <FormSection
        hint={
          values.cycleLength < 2
            ? undefined
            : values.rollover
              ? "Unused hours carry forward within each cycle and are lost at its end."
              : "Each month is independent, and its overage is billed monthly."
        }
      >
        <FormPanel>
          <FormPanelRow label="Start date" labelId="project-start-date-label">
            <StartDate value={values.startDate} onChange={(startDate) => onChange({ startDate })} />
          </FormPanelRow>
          <FormPanelRow label="Cycle length" htmlFor="project-cycle-length">
            <Select
              value={String(values.cycleLength)}
              onValueChange={(months) => onChange({ cycleLength: Number(months) })}
            >
              <SelectTrigger id="project-cycle-length" variant="ghost" className="min-w-0 flex-1 px-2 hover:bg-muted">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {Array.from({ length: 12 }, (_, index) => index + 1).map((months) => (
                    <SelectItem key={months} value={String(months)}>
                      {months} {months === 1 ? "month" : "months"}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </FormPanelRow>
          {values.cycleLength >= 2 ? (
            <FormPanelRow wide label="Roll over unused hours" htmlFor="project-rollover">
              <Switch
                id="project-rollover"
                checked={values.rollover}
                onCheckedChange={(rollover) => onChange({ rollover })}
              />
            </FormPanelRow>
          ) : null}
        </FormPanel>
      </FormSection>
    </>
  )
}

/** The one amount a project is about. Takes the focus. */
function BigAmount({
  label,
  currency,
  value,
  onValueChange,
}: {
  label: string
  currency: Currency
  value: string
  onValueChange: (text: string) => void
}) {
  return (
    <FormSection title={label}>
      <FormPanel>
        <AmountInput
          autoFocus
          aria-label={`${label}, ${currency}`}
          unit={currency}
          placeholder="0"
          value={value}
          onValueChange={onValueChange}
          aria-invalid={isNotAmount(value) || undefined}
          className="h-auto w-full rounded-xl border-0 bg-transparent px-3 py-4 sm:w-full sm:px-4 [&_[data-slot=input-group-addon]]:text-base [&_input]:h-10 [&_input]:px-0 [&_input]:text-left [&_input]:text-3xl [&_input]:font-semibold [&_input]:tracking-tight"
        />
      </FormPanel>
    </FormSection>
  )
}

function HoursInput({ value, onValueChange, ...props }: React.ComponentProps<typeof AmountInput>) {
  return (
    <AmountInput
      value={value}
      onValueChange={onValueChange}
      onBlur={() => {
        if (restingHours(value) !== value) onValueChange(restingHours(value))
      }}
      aria-invalid={isNotHours(value) || undefined}
      {...props}
    />
  )
}

function StartDate({ value, onChange }: { value: Date | undefined; onChange: (date: Date) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <FormPanelButton id="project-start-date" labelId="project-start-date-label" icon={<CalendarIcon />}>
          {value ? formatTimestampDate(value.getTime()) : <span className="text-muted-foreground">Pick a date</span>}
        </FormPanelButton>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} aria-label="Start date" className="w-auto p-0">
        <Calendar
          mode="single"
          autoFocus
          defaultMonth={value}
          selected={value}
          onSelect={(date) => {
            // Undefined is a press on the chosen day: it stays.
            if (date) onChange(date)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

const LoadingRow = () => (
  <FormPanelRow className="justify-between pr-4">
    <Skeleton className="h-4 w-28" />
    <Skeleton className="h-4 w-16" />
  </FormPanelRow>
)
