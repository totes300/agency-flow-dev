import type { FunctionArgs } from "convex/server"

import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { Currency } from "@/convex/lib/constants"
import { plainAmount, readAmount } from "@/lib/amount-input"
import { formatDateToYMD, round2 } from "@/lib/format"

type CreateProjectArgs = FunctionArgs<typeof api.projects.create>

export type BillingType = CreateProjectArgs["billingType"]

export const BILLING_TYPES: readonly { value: BillingType; label: string; description: string }[] = [
  { value: "fixed", label: "Fixed fee", description: "One agreed price" },
  { value: "t_and_m", label: "Time & materials", description: "Bill the hours worked" },
  { value: "retainer", label: "Retainer", description: "Monthly fee with hours" },
  { value: "non_billable", label: "Non-billable", description: "Internal work" },
]

/** Whether the prices of work count: a retainer and internal work have none. */
export const billsHours = (type: BillingType): boolean => type === "fixed" || type === "t_and_m"

/** An existing client, or the name of one to add. */
export type ClientChoice = { id: Id<"clients"> } | { newName: string }

export type ProjectFormValues = {
  title: string
  client: ClientChoice | null
  /** Of a new client. */
  contact: string
  email: string
  /** Undefined until the suggested code is here, or one is typed. */
  code: string | undefined
  team: Id<"users">[]
  billingType: BillingType
}

export const newProjectValues = (): ProjectFormValues => ({
  title: "",
  client: null,
  contact: "",
  email: "",
  code: undefined,
  team: [],
  billingType: "fixed",
})

/** The second step. Amounts and hours stay as they were typed. */
export type BillingValues = {
  price: string
  /** Hours by work category; only those that were touched. */
  estimates: Record<string, string>
  monthlyHours: string
  monthlyFee: string
  overageRate: string
  startDate: Date | undefined
  cycleLength: number
  rollover: boolean
}

export function newBillingValues(): BillingValues {
  const now = new Date()
  return {
    price: "",
    estimates: {},
    monthlyHours: "",
    monthlyFee: "",
    overageRate: "",
    startDate: new Date(now.getFullYear(), now.getMonth(), 1),
    cycleLength: 1,
    rollover: false,
  }
}

const HOURS_AND_MINUTES = /^\s*(\d+):([0-5]\d)\s*$/

/** One mark, and it is the decimal mark: "7.125" is no seven thousand hours, as it would be in `readAmount`. */
const DECIMAL_HOURS = /^\s*(?:\d+[.,]?\d*|[.,]\d+)\s*$/

/** "7.5", "7,5", or "1:30" for an hour and a half; null for anything else. */
export function readHours(text: string): number | null {
  const clock = HOURS_AND_MINUTES.exec(text)
  if (clock) return round2(Number(clock[1]) + Number(clock[2]) / 60)
  return DECIMAL_HOURS.test(text) ? round2(Number(text.replace(",", "."))) : null
}

/** The text of an hours field once it is left: plain digits, which `AmountInput` cannot take for thousands. */
export function restingHours(text: string): string {
  const hours = readHours(text)
  return hours === null ? text : plainAmount(hours)
}

/** Nothing typed counts as 0; null is a text that is not a number. */
const orZero = (text: string, read: (text: string) => number | null) => (text.trim() === "" ? 0 : read(text))

export const isNotAmount = (text: string): boolean => orZero(text, readAmount) === null
export const isNotHours = (text: string): boolean => orZero(text, readHours) === null

/** The hours of all estimates together, as far as they can be read. */
export const totalEstimate = (estimates: BillingValues["estimates"]): number =>
  Object.values(estimates).reduce((sum, text) => sum + (readHours(text) ?? 0), 0)

type BillingTerms = Omit<CreateProjectArgs, "clientId" | "name" | "billingType" | "code" | "teamMembers">

/**
 * The terms of a billing type as `projects.create` takes them, or null while it
 * would refuse them (`findBillingTermProblem`) or a field holds no number.
 */
export function billingTerms(type: BillingType, values: BillingValues): BillingTerms | null {
  if (type === "fixed") {
    const fixedPrice = readAmount(values.price)
    const estimates = Object.entries(values.estimates).map(([id, text]) => ({ id, hours: orZero(text, readHours) }))
    if (!fixedPrice || estimates.some(({ hours }) => hours === null)) return null
    return {
      fixedPrice,
      ...(estimates.length > 0
        ? {
            categoryEstimates: estimates
              .map(({ id, hours }) => ({
                workCategoryId: id as Id<"workCategories">,
                estimatedMinutes: Math.round((hours ?? 0) * 60),
              }))
              .filter(({ estimatedMinutes }) => estimatedMinutes > 0),
          }
        : {}),
    }
  }
  if (type === "retainer") {
    const includedMinutesPerMonth = Math.round((readHours(values.monthlyHours) ?? 0) * 60)
    const monthlyFee = orZero(values.monthlyFee, readAmount)
    const overageRate = readAmount(values.overageRate)
    if (!includedMinutesPerMonth || monthlyFee === null || !overageRate || !values.startDate) return null
    return {
      includedMinutesPerMonth,
      monthlyFee,
      overageRate,
      startDate: formatDateToYMD(values.startDate),
      cycleLength: values.cycleLength,
      rolloverEnabled: values.rollover,
    }
  }
  return {}
}

export function createProjectArgs(
  values: ProjectFormValues,
  clientId: Id<"clients">,
  terms: BillingTerms,
): CreateProjectArgs {
  return {
    clientId,
    name: values.title.trim(),
    billingType: values.billingType,
    code: values.code?.trim() || undefined,
    teamMembers: values.team.length > 0 ? values.team : undefined,
    ...terms,
  }
}

export function createClientArgs(
  name: string,
  values: ProjectFormValues,
  currency: Currency,
): FunctionArgs<typeof api.clients.create> {
  const contact = values.contact.trim()
  const email = values.email.trim()
  return {
    name: name.trim(),
    currency,
    ...(contact ? { billingName: contact } : {}),
    ...(email ? { billingEmail: email } : {}),
  }
}
