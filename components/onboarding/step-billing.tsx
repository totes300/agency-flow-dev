"use client"

import { useRef, type ReactNode } from "react"
import { BanIcon, RefreshCwIcon, TagIcon } from "lucide-react"
import { BillingFixed } from "@/components/onboarding/billing-fixed"
import { BillingRetainer } from "@/components/onboarding/billing-retainer"
import { Fold } from "@/components/onboarding/fold"
import { PrimaryButton, StepActions, StepBody, StepHeading, StepHelp } from "@/components/onboarding/step-layout"
import type { Setup } from "@/components/onboarding/use-onboarding"
import { ClockNavIcon } from "@/components/icons/nav-icons"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { BILLING_TYPES, amountOf, type BillingType, type OnboardingField } from "@/lib/onboarding/form"
import { formatRoundAmount } from "@/lib/onboarding/preview-text"
import { cn } from "@/lib/utils"

/** The set's own icons fill less of their box than Lucide's: these sizes look alike. */
const [OWN, LUCIDE] = ["size-4.5", "mx-0.25 size-4"]
const OPTIONS = {
  t_and_m: { icon: ClockNavIcon, size: OWN, label: "Time & materials", hint: "Every hour" },
  fixed: { icon: TagIcon, size: LUCIDE, label: "Fixed fee", hint: "One price" },
  retainer: { icon: RefreshCwIcon, size: LUCIDE, label: "Retainer", hint: "Hours every month" },
  non_billable: { icon: BanIcon, size: LUCIDE, label: "Non-billable", hint: "Not invoiced" },
} as const satisfies Record<BillingType, unknown>

export function StepBilling({ setup }: { setup: Setup }) {
  const { fields, goBack, saving, waiting, saveError, focusBilling } = setup
  const { form, errors, edit } = fields
  const byPointer = useRef(false)

  function choose(billingType: BillingType) {
    edit((current) => ({ ...current, billingType }), Object.keys(errors) as OnboardingField[])
    if (byPointer.current) focusBilling()
  }

  return (
    <>
      <StepHeading step={4} title="How do you bill it?" />
      <StepBody>
        <RadioGroup
          aria-label="Billing type"
          value={form.billingType}
          onValueChange={(value) => choose(value as BillingType)}
          onPointerDownCapture={() => {
            byPointer.current = true
          }}
          onKeyDownCapture={(event) => {
            byPointer.current = false
            // As from any field. A radio button does nothing with Enter by itself.
            if (event.key === "Enter" && (event.target as HTMLElement).role === "radio") event.currentTarget.closest("form")?.requestSubmit()
          }}
          className="gap-0 overflow-hidden rounded-xl border border-connector bg-card"
        >
          {BILLING_TYPES.map((type) => (
            <BillingOption key={type} type={type} selected={form.billingType === type}>
              {type === "t_and_m" ? (
                <StepHelp className="-mt-1.5 pl-14.5">
                  {`At your price of ${formatRoundAmount(amountOf(form, "billRate") ?? 0, form.currency)} an hour. You can set other rates on the project later.`}
                </StepHelp>
              ) : type === "fixed" ? (
                <BillingFixed fields={fields} />
              ) : type === "retainer" ? (
                <BillingRetainer fields={fields} />
              ) : null}
            </BillingOption>
          ))}
        </RadioGroup>
        <StepActions onBack={goBack} error={saveError} waiting={waiting}>
          <PrimaryButton busy={saving === "project"} busyLabel="Creating the project">
            Create project
          </PrimaryButton>
        </StepActions>
      </StepBody>
    </>
  )
}

function BillingOption({ type, selected, children }: { type: BillingType; selected: boolean; children: ReactNode }) {
  const { icon: Icon, size, label, hint } = OPTIONS[type]
  const id = `onboarding-billing-${type}`
  return (
    <div
      data-billing-open={selected || undefined}
      className={cn(
        "group/option border-border-subtle transition-colors duration-200 not-first:border-t",
        selected ? "bg-primary/5" : "pointer-fine:hover:bg-muted-subtle",
      )}
    >
      <label
        htmlFor={id}
        className="flex h-12 cursor-pointer items-center gap-2.75 pr-3.75 pl-3.5 min-[921px]:[@media(max-height:840px)]:h-11"
      >
        <RadioGroupItem
          id={id}
          value={type}
          className={cn("size-4.5 transition-colors", !selected && "pointer-fine:group-hover/option:border-muted-foreground")}
        />
        <Icon
          aria-hidden="true"
          className={cn("shrink-0 transition-colors duration-150", size, selected ? "text-primary-strong" : "text-muted-foreground")}
        />
        <span className={cn("flex-1 font-medium transition-colors duration-150", selected && "text-primary-strong")}>{`${label} `}</span>
        <span className="text-ui text-muted-foreground">{hint}</span>
      </label>
      {children ? (
        <Fold open={selected}>
          <div className="flex flex-col gap-3 px-3.5 pt-0.5 pb-3.5 min-[921px]:[@media(max-height:840px)]:gap-2.5 min-[921px]:[@media(max-height:840px)]:pb-3">
            {children}
          </div>
        </Fold>
      ) : null}
    </div>
  )
}
