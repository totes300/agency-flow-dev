"use client"

import { ChevronRightIcon } from "lucide-react"

import { LockedCurrency } from "@/components/currency/currency-label"
import { CurrencyPicker } from "@/components/currency/currency-picker"
import type { CurrencyRates } from "@/components/currency/use-currency-rates"
import { Dot } from "@/components/ui/dot"
import { FormPanelButton, FormPanelRow } from "@/components/ui/form-panel"
import { Skeleton } from "@/components/ui/skeleton"
import type { Currency } from "@/convex/lib/constants"

/** The currency of a new client, and how many of its rates are missing. Two rows of a `FormPanel`. */
export function CurrencyRows({
  currency,
  onCurrencyChange,
  rates,
  inUse,
  defaultCurrency,
  onOpenRates,
  focusRates = false,
}: {
  /** Undefined while the workspace's own is not known yet. */
  currency: Currency | undefined
  /** Left out: the currency is locked. */
  onCurrencyChange?: (currency: Currency) => void
  /** `useCurrencyRates(currency)`. */
  rates: CurrencyRates | undefined
  inUse: readonly string[]
  defaultCurrency: string | undefined
  onOpenRates: () => void
  /** Takes the focus when it appears: the way back from the rates. */
  focusRates?: boolean
}) {
  const missing = rates ? rates.missing.people + rates.missing.work : undefined
  return (
    <>
      <FormPanelRow label="Currency" labelId="currency-label">
        {onCurrencyChange ? (
          <CurrencyPicker
            id="currency"
            labelId="currency-label"
            value={currency}
            onSelect={onCurrencyChange}
            inUse={inUse}
            defaultCurrency={defaultCurrency}
          />
        ) : currency ? (
          <LockedCurrency currency={currency} />
        ) : null}
      </FormPanelRow>
      <FormPanelRow label={currency ? `${currency} rates` : "Rates"} labelId="currency-rates-label">
        <FormPanelButton
          id="currency-rates"
          labelId="currency-rates-label"
          icon={<ChevronRightIcon />}
          autoFocus={focusRates}
          disabled={!currency}
          onClick={onOpenRates}
        >
          {missing === undefined ? (
            <Skeleton className="h-4 w-20" />
          ) : missing > 0 ? (
            <>
              <Dot tone="warning" />
              <span className="tabular-nums">{missing} not set</span>
            </>
          ) : (
            <span className="text-muted-foreground">All set</span>
          )}
        </FormPanelButton>
      </FormPanelRow>
    </>
  )
}

/**
 * What to know about the currency of a client; undefined when there is nothing.
 * `billsHours`: whether the project at hand charges by the hour or has a fixed
 * fee, so that the prices of work count; a client can have any project.
 * `isLocked`: the client exists, so its currency is no longer a choice.
 */
export function currencyHint(
  currency: Currency | undefined,
  rates: CurrencyRates | undefined,
  { billsHours = true, isLocked = false }: { billsHours?: boolean; isLocked?: boolean } = {},
): string | undefined {
  const sentences = isLocked ? [] : ["The currency can’t be changed later."]
  if (currency && rates) {
    if (rates.missing.people > 0) {
      sentences.push(`People without a ${currency} rate can’t log time for this client.`)
    } else if (rates.missing.work > 0 && billsHours) {
      sentences.push(`Billable time on hourly and fixed-fee projects needs a ${currency} price.`)
    }
  }
  return sentences.join(" ") || undefined
}
