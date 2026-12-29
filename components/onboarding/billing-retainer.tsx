"use client"

import { Fold } from "@/components/onboarding/fold"
import { CycleStepper } from "@/components/onboarding/cycle-stepper"
import { StartDateField } from "@/components/onboarding/start-date-field"
import { FieldPair } from "@/components/onboarding/step-layout"
import { fieldId, type OnboardingFormState } from "@/components/onboarding/use-onboarding-form"
import { FloatingAmountField } from "@/components/ui/floating-amount-field"
import { FloatingFieldMessage, messageId } from "@/components/ui/floating-field"
import { Switch } from "@/components/ui/switch"
import { formatAmount } from "@/lib/amount-input"
import { currencySign, hourlyStep } from "@/lib/onboarding/currencies"
import { exampleHour } from "@/lib/onboarding/preview-numbers"

/** Inside this panel a phone has no room for "HUF 3,600,000" or a date in half its width. */
const PAIR = "max-[430px]:grid-cols-1"

/** Hours every month: how many, for how much, what comes after them, and whether they are kept. */
export function BillingRetainer({ fields }: { fields: OnboardingFormState }) {
  const { form, field } = fields
  const example = exampleHour(form.currency).bill
  const step = hourlyStep(form.currency)
  const sign = currencySign(form.currency)

  return (
    <>
      <FieldPair className={PAIR}>
        <FloatingAmountField {...field("includedHours")} label="Hours a month" unit="h" step={5} placeholder="20" />
        <FloatingAmountField
          {...field("monthlyFee")}
          label="Monthly fee"
          prefix={sign}
          step={step * 20}
          placeholder={formatAmount(example * 20)}
        />
      </FieldPair>
      <FieldPair className={PAIR}>
        <FloatingAmountField
          {...field("overageRate")}
          label="Extra hours"
          prefix={sign}
          unit="/ h"
          step={step}
          placeholder={formatAmount(example)}
        />
        <StartDateField fields={fields} />
      </FieldPair>
      <Rollover fields={fields} />
    </>
  )
}

function Rollover({ fields: { form, errors, edit, around } }: { fields: OnboardingFormState }) {
  const cycleId = fieldId("cycleLength")
  return (
    <div className="rounded-lg border border-connector bg-card">
      <label {...around("rollover")} className="flex cursor-pointer items-center gap-3 px-3.5 py-2.75">
        <span className="flex-1">
          <span id="onboarding-rollover-label" className="block leading-4.75 font-medium">
            Rollover
          </span>
          <span id="onboarding-rollover-help" className="block text-xs leading-4.25 text-muted-foreground">
            Unused hours move to the next month
          </span>
        </span>
        <Switch
          aria-labelledby="onboarding-rollover-label"
          aria-describedby="onboarding-rollover-help"
          checked={form.rollover}
          onCheckedChange={(rollover) => edit((current) => ({ ...current, rollover }), ["cycleLength"])}
          className="data-[state=checked]:bg-primary data-[state=unchecked]:bg-subtle-foreground"
        />
      </label>
      <Fold open={form.rollover}>
        <div {...around("cycleLength")} className="border-t border-border-subtle py-2.5 pr-2.5 pl-3.5">
          <div className="flex items-center justify-between gap-2">
            <span>
              <span id={`${cycleId}-label`} className="block font-medium">
                Settle every
              </span>
              <span className="block text-xs leading-4.25 text-muted-foreground">Hours still left then expire</span>
            </span>
            <CycleStepper
              labelledBy={`${cycleId}-label`}
              describedBy={errors.cycleLength ? messageId(cycleId) : undefined}
              value={form.cycleLength}
              onChange={(cycleLength) => edit((current) => ({ ...current, cycleLength }), ["cycleLength"])}
            />
          </div>
          <FloatingFieldMessage id={cycleId} error={errors.cycleLength} />
        </div>
      </Fold>
    </div>
  )
}
