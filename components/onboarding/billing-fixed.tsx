"use client"

import { FoldSwap } from "@/components/onboarding/fold"
import { AddButton, FieldPair, StepHelp, TextButton } from "@/components/onboarding/step-layout"
import { useFoldFocus } from "@/components/onboarding/use-fold-focus"
import type { OnboardingFormState } from "@/components/onboarding/use-onboarding-form"
import { FloatingAmountField } from "@/components/ui/floating-amount-field"
import { formatAmount } from "@/lib/amount-input"
import { currencySign, hourlyStep } from "@/lib/onboarding/currencies"
import { ESTIMATE_CATEGORIES, ESTIMATE_FIELDS, estimateField, removeEstimates } from "@/lib/onboarding/form"
import { exampleHour } from "@/lib/onboarding/preview-numbers"
import { estimateSummary } from "@/lib/onboarding/step-text"

/** One price, and the hours it is expected to take. */
export function BillingFixed({ fields: { form, field, edit } }: { fields: OnboardingFormState }) {
  const { ref, open, close } = useFoldFocus()
  return (
    <>
      <FloatingAmountField
        {...field("price")}
        label="Price"
        prefix={currencySign(form.currency)}
        step={hourlyStep(form.currency) * 100}
        placeholder={formatAmount(exampleHour(form.currency).bill * 125)}
      />
      <div ref={ref}>
        <FoldSwap
          open={form.showEstimates}
          closed={
            <AddButton onClick={() => open(() => edit((current) => ({ ...current, showEstimates: true })))}>
              Add estimated hours
            </AddButton>
          }
        >
          <FieldPair>
            {ESTIMATE_CATEGORIES.map((category) => (
              <FloatingAmountField
                key={category}
                {...field(estimateField(category))}
                label={category}
                unit="h"
                step={5}
                placeholder="0"
              />
            ))}
          </FieldPair>
          <div className="mt-2 flex justify-between gap-3 px-0.5">
            <StepHelp className="tabular-nums">{estimateSummary(form)}</StepHelp>
            <TextButton onClick={() => close(() => edit(removeEstimates, ESTIMATE_FIELDS))}>Remove</TextButton>
          </div>
        </FoldSwap>
      </div>
    </>
  )
}
