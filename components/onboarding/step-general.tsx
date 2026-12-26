"use client"

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Label } from "@/components/ui/label"
import { CURRENCIES } from "@/convex/lib/constants"
import type { Currency, RoundingMinutes } from "@/convex/lib/constants"
import { COMMON_TIMEZONES, ROUNDING_LABELS } from "@/lib/display-constants"
import { ROUNDING_OPTIONS } from "@/convex/lib/constants"

/** The common timezones, plus the current one (e.g. the browser's default) when it is not among them. */
function timezoneOptions(current: string): readonly string[] {
  return (COMMON_TIMEZONES as readonly string[]).includes(current) ? COMMON_TIMEZONES : [current, ...COMMON_TIMEZONES]
}

export function StepGeneral({
  timezone,
  currency,
  rounding,
  onTimezoneChange,
  onCurrencyChange,
  onRoundingChange,
}: {
  timezone: string
  currency: Currency
  rounding: RoundingMinutes
  onTimezoneChange: (v: string) => void
  onCurrencyChange: (v: Currency) => void
  onRoundingChange: (v: RoundingMinutes) => void
}) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Label htmlFor="timezone">Timezone</Label>
        <Select value={timezone} onValueChange={onTimezoneChange}>
          <SelectTrigger id="timezone">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {timezoneOptions(timezone).map((tz) => (
              <SelectItem key={tz} value={tz}>
                {tz.replace(/_/g, " ")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="currency">Default currency</Label>
        <Select value={currency} onValueChange={(v) => onCurrencyChange(v as Currency)}>
          <SelectTrigger id="currency">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CURRENCIES.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-2">
        <Label>Invoice rounding</Label>
        <p className="text-xs text-muted-foreground">
          New invoices round each line&apos;s time up to this increment.
          Timesheets always keep exact time. You can change it per invoice.
        </p>
        <RadioGroup
          value={String(rounding)}
          onValueChange={(v) => onRoundingChange(Number(v) as RoundingMinutes)}
          className="flex flex-col gap-1"
        >
          {ROUNDING_OPTIONS.map((opt) => (
            <div key={opt} className="flex items-center gap-2">
              <RadioGroupItem value={String(opt)} id={`rounding-${opt}`} />
              <Label htmlFor={`rounding-${opt}`} className="font-normal">
                {ROUNDING_LABELS[opt]}
              </Label>
            </div>
          ))}
        </RadioGroup>
      </div>
    </div>
  )
}
