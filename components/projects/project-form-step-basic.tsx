"use client"

import { RadioGroup as RadioGroupPrimitive } from "radix-ui"

import { CurrencyRows, currencyHint } from "@/components/currency/currency-rows"
import type { useCurrencyRates } from "@/components/currency/use-currency-rates"
import { ProjectFormClientPicker, type PickableClient } from "@/components/projects/project-form-client-picker"
import { ProjectFormTeam } from "@/components/projects/project-form-team"
import {
  BILLING_TYPES,
  billsHours,
  type BillingType,
  type ClientChoice,
  type ProjectFormValues,
} from "@/components/projects/project-form-values"
import { FormPanel, FormPanelRow, FormSection } from "@/components/ui/form-panel"
import { Input } from "@/components/ui/input"
import { RadioGroup } from "@/components/ui/radio-group"
import type { Currency } from "@/convex/lib/constants"

type ProjectFormStepBasicProps = ReturnType<typeof useCurrencyRates> & {
  values: ProjectFormValues
  onChange: (change: Partial<ProjectFormValues>) => void
  onClientChange: (choice: ClientChoice) => void
  onBillingTypeChange: (type: BillingType) => void
  clients: readonly PickableClient[] | undefined
  members: React.ComponentProps<typeof ProjectFormTeam>["members"]
  /** The client's; undefined while no client is chosen or the workspace's own is not known yet. */
  currency: Currency | undefined
  onCurrencyChange: (currency: Currency) => void
  defaultCurrency: Currency | undefined
  onOpenRates: () => void
  focusRates: boolean
}

/** What the project is, whose, and how it is billed. */
export function ProjectFormStepBasic({
  values,
  onChange,
  onClientChange,
  onBillingTypeChange,
  clients,
  members,
  currency,
  onCurrencyChange,
  defaultCurrency,
  rates,
  inUse,
  onOpenRates,
  focusRates,
}: ProjectFormStepBasicProps) {
  const { client, billingType } = values
  const isNewClient = client !== null && "newName" in client
  const hasClient = isNewClient || currency !== undefined

  return (
    <>
      <Input
        variant="ghost"
        inputSize="title"
        value={values.title}
        onChange={(event) => onChange({ title: event.target.value })}
        placeholder="Project name"
        aria-label="Project name"
        maxLength={100}
        autoComplete="off"
      />

      <FormSection
        hint={
          hasClient
            ? currencyHint(currency, rates, { billsHours: billsHours(billingType), isLocked: !isNewClient })
            : undefined
        }
      >
        <FormPanel>
          <FormPanelRow label="Client" labelId="project-client-label">
            <ProjectFormClientPicker
              id="project-client"
              labelId="project-client-label"
              clients={clients}
              value={client}
              onSelect={onClientChange}
            />
          </FormPanelRow>
          {hasClient ? (
            <CurrencyRows
              currency={currency}
              onCurrencyChange={isNewClient ? onCurrencyChange : undefined}
              rates={rates}
              inUse={inUse}
              defaultCurrency={defaultCurrency}
              onOpenRates={onOpenRates}
              focusRates={focusRates}
            />
          ) : null}
          {isNewClient ? (
            <>
              <FormPanelRow label="Contact" htmlFor="project-client-contact">
                <Input
                  id="project-client-contact"
                  variant="cell"
                  value={values.contact}
                  onChange={(event) => onChange({ contact: event.target.value })}
                  placeholder="Name"
                  autoComplete="off"
                />
              </FormPanelRow>
              <FormPanelRow label="Email" htmlFor="project-client-email">
                <Input
                  id="project-client-email"
                  variant="cell"
                  type="email"
                  value={values.email}
                  onChange={(event) => onChange({ email: event.target.value })}
                  placeholder="name@company.com"
                  autoComplete="off"
                />
              </FormPanelRow>
            </>
          ) : null}
        </FormPanel>
      </FormSection>

      <FormPanel>
        <FormPanelRow label="Code" htmlFor="project-code">
          <Input
            id="project-code"
            variant="cell"
            value={values.code ?? ""}
            onChange={(event) => onChange({ code: event.target.value.toUpperCase() })}
            placeholder="From the client"
            autoComplete="off"
            className="font-mono placeholder:font-sans"
          />
        </FormPanelRow>
        <ProjectFormTeam members={members} value={values.team} onChange={(team) => onChange({ team })} />
      </FormPanel>

      <FormSection title="Billing" titleId="project-billing-type" description="Can’t be changed later">
        <RadioGroup
          aria-labelledby="project-billing-type"
          value={billingType}
          onValueChange={(type) => onBillingTypeChange(type as BillingType)}
          className="grid-cols-2"
        >
          {BILLING_TYPES.map(({ value, label, description }) => (
            <RadioGroupPrimitive.Item
              key={value}
              value={value}
              aria-labelledby={`project-billing-${value}`}
              aria-describedby={`project-billing-${value}-help`}
              className="flex min-w-0 flex-col gap-0.5 rounded-xl border bg-card px-3 py-3 text-left transition-colors outline-none hover:bg-muted-subtle focus-visible:ring-2 focus-visible:ring-ring/40 data-[state=checked]:border-primary data-[state=checked]:bg-card data-[state=checked]:inset-ring data-[state=checked]:inset-ring-primary sm:px-3.5"
            >
              <span id={`project-billing-${value}`} className="font-medium">
                {label}
              </span>
              <span id={`project-billing-${value}-help`} className="text-ui text-muted-foreground">
                {description}
              </span>
            </RadioGroupPrimitive.Item>
          ))}
        </RadioGroup>
      </FormSection>
    </>
  )
}
