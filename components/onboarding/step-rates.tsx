"use client"

import { useMemo } from "react"
import { Fold } from "@/components/onboarding/fold"
import { FieldPair, PrimaryButton, StepActions, StepBody, StepHeading, StepHelp } from "@/components/onboarding/step-layout"
import type { Setup } from "@/components/onboarding/use-onboarding"
import { FloatingAmountField } from "@/components/ui/floating-amount-field"
import { formatAmount } from "@/lib/amount-input"
import { useLastDefined } from "@/lib/hooks/use-last-defined"
import { currencySign, hourlyStep } from "@/lib/onboarding/currencies"
import { isFilled, type OnboardingForm } from "@/lib/onboarding/form"
import { exampleHour } from "@/lib/onboarding/preview-numbers"
import { hourSplit } from "@/lib/onboarding/step-text"
import { cn } from "@/lib/utils"

/** Short where two amounts share a phone's width. */
const AN_HOUR = (
  <>
    / h<span className="max-[921px]:hidden">our</span>
  </>
)

export function StepRates({ setup: { fields, goBack, saveError } }: { setup: Setup }) {
  const { form, field } = fields
  const example = exampleHour(form.currency)
  const amount = { prefix: currencySign(form.currency), unit: AN_HOUR, step: hourlyStep(form.currency) }
  const isEmptied = form.currencyMoved && !isFilled(form.billRate) && !isFilled(form.costRate)

  return (
    <>
      <StepHeading step={2} title="What is an hour worth?">
        {isEmptied
          ? `The currency is now ${form.currency}, so enter your numbers again.`
          : "Rough numbers are fine. You can change them in Settings."}
      </StepHeading>
      <StepBody>
        <div>
          <FieldPair>
            <FloatingAmountField {...field("billRate")} {...amount} label="You charge" placeholder={formatAmount(example.bill)} />
            <FloatingAmountField {...field("costRate")} {...amount} label="It costs you" placeholder={formatAmount(example.cost)} />
          </FieldPair>
          <HourSplit form={form} />
        </div>
        <StepHelp>Cost is salary and overhead. Only admins see it.</StepHelp>
        <StepActions onBack={goBack} error={saveError}>
          <PrimaryButton>Continue</PrimaryButton>
        </StepActions>
      </StepBody>
    </>
  )
}

/** What an hour leaves: a bar that follows the two numbers. */
function HourSplit({ form }: { form: OnboardingForm }) {
  const split = useMemo(() => hourSplit(form), [form])
  // The last one stays while it closes.
  const shown = useLastDefined(split ?? undefined)
  return (
    <Fold open={split !== null}>
      <div className="px-0.5 pt-3.5 pb-0.5">
        <div
          aria-hidden="true"
          className={cn("relative h-2 overflow-hidden rounded-full transition-colors duration-200", shown?.isLoss ? "bg-destructive" : "bg-sidebar-border")}
        >
          <div
            className="absolute inset-0 origin-right bg-(--hue-green) transition-transform duration-320 ease-snap motion-reduce:transition-none"
            style={{ transform: `scaleX(${shown?.kept ?? 0})` }}
          />
        </div>
        <p
          aria-live="polite"
          className={cn("mt-2 text-ui leading-4.5 font-medium tabular-nums transition-colors duration-200", shown?.isLoss && "text-destructive")}
        >
          {shown?.text}
        </p>
      </div>
    </Fold>
  )
}
