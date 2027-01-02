"use client"

import { useRef, useState } from "react"
import { useMutation, useQuery } from "convex/react"
import { useRouter } from "next/navigation"
import { flushSync } from "react-dom"

import { RatesView } from "@/components/currency/rates-view"
import { toastCreated } from "@/components/currency/toast-created"
import { useCurrencyRates } from "@/components/currency/use-currency-rates"
import { ProjectFormStepBasic } from "@/components/projects/project-form-step-basic"
import { ProjectFormStepBilling } from "@/components/projects/project-form-step-billing"
import {
  BILLING_TYPES,
  billingTerms,
  billsHours,
  createClientArgs,
  createProjectArgs,
  newBillingValues,
  newProjectValues,
  type BillingType,
  type BillingValues,
  type ClientChoice,
  type ProjectFormValues,
} from "@/components/projects/project-form-values"
import { FormModal, FormModalView } from "@/components/ui/form-modal"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { Currency } from "@/convex/lib/constants"
import { extractErrorMessage, toastError } from "@/lib/toast-helpers"

/** A second click or key meant for the view before it must not press this one's button. */
const SETTLE_MS = 300

type ProjectFormModalProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function ProjectFormModal({ open, onOpenChange }: ProjectFormModalProps) {
  return (
    <FormModal surface="sheet" open={open} onOpenChange={onOpenChange}>
      {/* Only there while the dialog is: every opening starts empty. */}
      <ProjectForm onClose={() => onOpenChange(false)} />
    </FormModal>
  )
}

function ProjectForm({ onClose }: { onClose: () => void }) {
  const createProject = useMutation(api.projects.create)
  const createClient = useMutation(api.clients.create)
  const removeClient = useMutation(api.clients.remove)
  const nextCode = useQuery(api.projects.nextCode, {})
  const settings = useQuery(api.orgSettings.get, {})
  const clients = useQuery(api.clients.list, { includeArchived: false })
  const members = useQuery(api.orgMembers.listOrgMembers, {})
  const categories = useQuery(api.workCategories.list, { includeArchived: false })
  const router = useRouter()

  const [values, setValues] = useState(newProjectValues)
  const [billing, setBilling] = useState(newBillingValues)
  const [pickedCurrency, setPickedCurrency] = useState<Currency>()
  const [view, setView] = useState<"basic" | "billing" | "rates">("basic")
  /** The view the first step was left for. */
  const [cameFrom, setCameFrom] = useState<"billing" | "rates">()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")
  const submit = useRef<HTMLButtonElement>(null)
  const backArrow = useRef<HTMLButtonElement>(null)
  const viewChangedAt = useRef(-Infinity)

  // Once: a code that was changed or emptied stays so.
  if (nextCode && values.code === undefined) setValues({ ...values, code: nextCode })

  const choice = values.client
  const newClientName = choice && "newName" in choice ? choice.newName : undefined
  const existing = choice && "id" in choice ? clients?.find((client) => client._id === choice.id) : undefined
  const defaultCurrency = settings === undefined ? undefined : ((settings?.defaultCurrency ?? "USD") as Currency)
  const currency =
    newClientName !== undefined ? (pickedCurrency ?? defaultCurrency) : (existing?.currency as Currency | undefined)
  const { rates, inUse } = useCurrencyRates(currency)

  const { billingType } = values
  const terms = billingTerms(billingType, billing)
  const isComplete = values.title.trim() !== "" && currency !== undefined

  const change = (part: Partial<ProjectFormValues>) => setValues((before) => ({ ...before, ...part }))

  function chooseClient(client: ClientChoice) {
    change({ client })
    if ("id" in client) setPickedCurrency(undefined)
  }

  function chooseBillingType(type: BillingType) {
    change({ billingType: type })
    setBilling(newBillingValues())
    setError("")
  }

  function openBilling() {
    viewChangedAt.current = performance.now()
    flushSync(() => {
      setError("")
      setView("billing")
    })
    // The amount took the focus. Hourly prices have nothing to fill in, and the next Enter must not create.
    if (billingType === "t_and_m") backArrow.current?.focus()
  }

  function back(from: "billing" | "rates") {
    viewChangedAt.current = performance.now()
    flushSync(() => {
      setError("")
      setCameFrom(from)
      setView("basic")
    })
    if (from === "billing") submit.current?.focus()
  }

  async function handleCreate() {
    if (!isComplete || !currency || !terms) return
    if (performance.now() - viewChangedAt.current < SETTLE_MS) return
    setSubmitting(true)
    setError("")
    try {
      let clientId: Id<"clients">
      if (newClientName !== undefined) clientId = await createClient(createClientArgs(newClientName, values, currency))
      else if (existing) clientId = existing._id
      else return

      let projectId: Id<"projects">
      try {
        projectId = await createProject(createProjectArgs(values, clientId, terms))
      } catch (projectError) {
        // Nobody asked for a client without its project, and its name would be taken at the next try.
        if (newClientName !== undefined) {
          await removeClient({ id: clientId }).catch((err) => toastError(err, "Failed to clean up client"))
        }
        throw projectError
      }

      if (newClientName !== undefined) {
        toastCreated(values.title.trim(), {
          currency,
          missing: rates ? rates.missing.people + (billsHours(billingType) ? rates.missing.work : 0) : 0,
        })
      }
      onClose()
      router.push(`/projects/${projectId}`)
    } catch (err) {
      setError(extractErrorMessage(err, "Something went wrong"))
    } finally {
      setSubmitting(false)
    }
  }

  if (view === "rates" && currency) {
    return <RatesView currency={currency} onDone={() => back("rates")} onBack={() => back("rates")} />
  }

  if (view === "billing" && currency) {
    return (
      <FormModalView
        key="billing"
        title={BILLING_TYPES.find((type) => type.value === billingType)?.label}
        onBack={() => back("billing")}
        onSubmit={handleCreate}
        submitLabel="Create project"
        submitDisabled={!isComplete || !terms}
        backRef={backArrow}
        busy={submitting}
        error={error}
        enter="forward"
      >
        <p className="px-3 wrap-anywhere text-muted-foreground sm:px-4">
          {values.title.trim()} for {newClientName ?? existing?.name}
        </p>
        <ProjectFormStepBilling
          billingType={billingType}
          currency={currency}
          values={billing}
          onChange={(part: Partial<BillingValues>) => setBilling((before) => ({ ...before, ...part }))}
          rates={rates}
          categories={categories}
        />
      </FormModalView>
    )
  }

  const isNonBillable = billingType === "non_billable"
  return (
    <FormModalView
      key="basic"
      title="New project"
      onSubmit={isNonBillable ? handleCreate : openBilling}
      submitLabel={isNonBillable ? "Create project" : "Continue"}
      submitDisabled={!isComplete}
      submitRef={submit}
      busy={submitting}
      error={error}
      enter={cameFrom && "back"}
    >
      <ProjectFormStepBasic
        values={values}
        onChange={change}
        onClientChange={chooseClient}
        onBillingTypeChange={chooseBillingType}
        clients={clients}
        members={members}
        currency={currency}
        onCurrencyChange={setPickedCurrency}
        defaultCurrency={defaultCurrency}
        rates={rates}
        inUse={inUse}
        onOpenRates={() => setView("rates")}
        focusRates={cameFrom === "rates"}
      />
    </FormModalView>
  )
}
