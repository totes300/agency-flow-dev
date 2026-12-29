import { CURRENCIES, DEFAULT_CATEGORIES, type Currency, type DefaultCategoryName } from "@/convex/lib/constants"
import { isEmailAddress } from "@/convex/lib/emails"
import { deriveIdentifierKey, isValidIdentifierKey } from "@/convex/tasks/model"
import { readAmount } from "@/lib/amount-input"

/**
 * The onboarding form: what somebody typed, the rules for it, and what it means
 * for the server. No React here. The steps edit it, the preview reads it, and
 * `convex/onboarding.ts` names a refused value with the same field names.
 */

/** Estimated hours are asked for the work categories every new workspace starts with. */
export type EstimateField = `estimate.${DefaultCategoryName}`
export const estimateField = (category: DefaultCategoryName): EstimateField => `estimate.${category}`
export const ESTIMATE_CATEGORIES = DEFAULT_CATEGORIES.map((category) => category.name)
export const ESTIMATE_FIELDS = ESTIMATE_CATEGORIES.map(estimateField)

export const BILLING_TYPES = ["t_and_m", "fixed", "retainer", "non_billable"] as const
export type BillingType = (typeof BILLING_TYPES)[number]

/** Amounts and hours, kept as typed. */
export type AmountField = "billRate" | "costRate" | "price" | "includedHours" | "monthlyFee" | "overageRate" | EstimateField
export type TextField = "companyName" | "clientName" | "contactName" | "contactEmail" | "projectName" | "projectCode"
/** Every field a message can belong to. */
export type OnboardingField = TextField | AmountField | "currency" | "timezone" | "startDate" | "cycleLength"

export type OnboardingForm = Record<TextField | AmountField, string> & {
  currency: Currency
  timezone: string
  billingType: BillingType
  /** YYYY-MM-DD */
  startDate: string
  rollover: boolean
  cycleLength: number
  /** The suggested code and extra-hours rate follow their source until somebody types their own. */
  codeEdited: boolean
  overageEdited: boolean
  showContact: boolean
  showEstimates: boolean
  /** Prices put away per currency when the currency changes, so they come back with it. */
  keptPrices: Partial<Record<Currency, KeptPrices>>
  /** The currency was changed after prices were entered: step 2 says why its fields are empty. */
  currencyMoved: boolean
}

export type KeptPrices = Record<"billRate" | "costRate" | "price" | "monthlyFee" | "overageRate", string> & { overageEdited: boolean }

export type FormStep = 1 | 2 | 3 | 4
export type FieldErrors = Partial<Record<OnboardingField, string>>

export const MIN_CYCLE = 2
export const MAX_CYCLE = 12

export function emptyForm(start: { companyName: string; timezone: string; startDate: string }): OnboardingForm {
  return {
    companyName: start.companyName,
    currency: "EUR",
    timezone: start.timezone,
    billRate: "",
    costRate: "",
    clientName: "",
    contactName: "",
    contactEmail: "",
    projectName: "",
    projectCode: "",
    billingType: "t_and_m",
    price: "",
    "estimate.Copywriting": "",
    "estimate.Design": "",
    "estimate.Development": "",
    "estimate.PM": "",
    includedHours: "",
    monthlyFee: "",
    overageRate: "",
    startDate: start.startDate,
    rollover: false,
    cycleLength: 3,
    codeEdited: false,
    overageEdited: false,
    showContact: false,
    showEstimates: false,
    keptPrices: {},
    currencyMoved: false,
  }
}

export const isFilled = (value: string) => value.trim() !== ""

/** The number in an amount field, or null when it is empty or not a number. */
export function amountOf(form: OnboardingForm, field: AmountField): number | null {
  return readAmount(form[field])
}

/** The code the app would suggest for this client and project; empty until there is a client. */
export function suggestedCode(form: Pick<OnboardingForm, "clientName" | "projectName">): string {
  if (!isFilled(form.clientName)) return ""
  return deriveIdentifierKey(form.clientName, deriveIdentifierKey(form.projectName, "PRJ"))
}

/** Suggested values follow what they come from until somebody types their own. */
function withSuggestions(form: OnboardingForm): OnboardingForm {
  return {
    ...form,
    projectCode: form.codeEdited ? form.projectCode : suggestedCode(form),
    overageRate: form.overageEdited ? form.overageRate : form.billRate,
  }
}

/** A typed value. An emptied code belongs to the suggestion again, which shows once the field is left (`leaveField`). */
export function changeField(form: OnboardingForm, field: TextField | AmountField, value: string): OnboardingForm {
  if (field === "projectCode") {
    const code = value.toUpperCase().replace(/[^A-Z0-9]/g, "")
    return { ...form, projectCode: code, codeEdited: code !== "" }
  }
  const next = { ...form, [field]: value }
  if (field === "overageRate") return { ...next, overageEdited: true }
  return withSuggestions(next)
}

/** An emptied code field shows the suggestion again. */
export function leaveField(form: OnboardingForm, field: OnboardingField): OnboardingForm {
  if (field !== "projectCode" || isFilled(form.projectCode)) return form
  return withSuggestions({ ...form, codeEdited: false })
}

/** "Remove contact" and "Remove": the fold closes and what was in it is gone. */
export const removeContact = (form: OnboardingForm): OnboardingForm => ({
  ...form,
  contactName: "",
  contactEmail: "",
  showContact: false,
})
export const removeEstimates = (form: OnboardingForm): OnboardingForm => ({
  ...form,
  ...(Object.fromEntries(ESTIMATE_FIELDS.map((field) => [field, ""])) as Record<EstimateField, string>),
  showEstimates: false,
})

/** Opens the fold a field is in, so its message can be seen. */
export function revealField(form: OnboardingForm, field: OnboardingField): OnboardingForm {
  if (field === "contactName" || field === "contactEmail") return { ...form, showContact: true }
  if (field.startsWith("estimate.")) return { ...form, showEstimates: true }
  return form
}

/**
 * A price means nothing in another currency: the prices are put away under the
 * old one, and the ones typed earlier in the new one come back.
 */
export function changeCurrency(form: OnboardingForm, currency: Currency): OnboardingForm {
  if (currency === form.currency) return form
  const kept: KeptPrices = {
    billRate: form.billRate,
    costRate: form.costRate,
    price: form.price,
    monthlyFee: form.monthlyFee,
    overageRate: form.overageRate,
    overageEdited: form.overageEdited,
  }
  const empty: KeptPrices = { billRate: "", costRate: "", price: "", monthlyFee: "", overageRate: "", overageEdited: false }
  return {
    ...form,
    ...(form.keptPrices[currency] ?? empty),
    currency,
    keptPrices: { ...form.keptPrices, [form.currency]: kept },
    currencyMoved: form.currencyMoved || isFilled(form.billRate) || isFilled(form.costRate),
  }
}

/** What stops this step, by field. The texts are the approved ones. */
export function stepErrors(form: OnboardingForm, step: FormStep): FieldErrors {
  const errors: FieldErrors = {}
  const above0 = (field: AmountField, whenEmpty: string) => {
    if ((amountOf(form, field) ?? 0) > 0) return
    errors[field] = isFilled(form[field]) ? "This has to be above 0" : whenEmpty
  }
  const numberOrEmpty = (field: AmountField) => {
    if (isFilled(form[field]) && amountOf(form, field) === null) errors[field] = "Enter a number"
  }
  switch (step) {
    case 1:
      if (!isFilled(form.companyName)) errors.companyName = "Enter your company name"
      break
    case 2:
      above0("billRate", "Enter your hourly price")
      if (!isFilled(form.costRate)) errors.costRate = "Enter a cost, 0 is fine"
      else if (amountOf(form, "costRate") === null) errors.costRate = "Enter a number, 0 is fine"
      break
    case 3: {
      if (!isFilled(form.clientName)) errors.clientName = "Enter the client's name"
      if (!isFilled(form.projectName)) errors.projectName = "Enter a project name"
      if (form.projectCode && !isValidIdentifierKey(form.projectCode)) errors.projectCode = "Start with a letter"
      const [name, email] = [isFilled(form.contactName), isFilled(form.contactEmail)]
      if (email && !isEmailAddress(form.contactEmail.trim())) errors.contactEmail = "Check the address"
      if (name && !email) errors.contactEmail = "Enter an e-mail address"
      if (email && !name) errors.contactName = "Enter the contact's name"
      break
    }
    case 4:
      if (form.billingType === "fixed") {
        above0("price", "Enter the price")
        if (form.showEstimates) ESTIMATE_FIELDS.forEach(numberOrEmpty)
      }
      if (form.billingType === "retainer") {
        above0("includedHours", "Enter the hours")
        numberOrEmpty("monthlyFee")
        above0("overageRate", "Enter a rate")
        if (!form.startDate) errors.startDate = "Pick a date"
      }
  }
  return errors
}

/** The first of these steps that something is missing on. */
export function firstUnfinishedStep(form: OnboardingForm, steps: readonly FormStep[]): FormStep | null {
  return steps.find((step) => Object.keys(stepErrors(form, step)).length > 0) ?? null
}

/** The step a field is asked on, so a value the server refuses opens at its field. */
export function stepOfField(field: OnboardingField): FormStep {
  switch (field) {
    case "companyName":
    case "currency":
    case "timezone":
      return 1
    case "billRate":
    case "costRate":
      return 2
    case "clientName":
    case "contactName":
    case "contactEmail":
    case "projectName":
    case "projectCode":
      return 3
    default:
      return 4
  }
}

const FIELDS: ReadonlySet<unknown> = new Set<OnboardingField>([
  "companyName", "currency", "timezone",
  "billRate", "costRate",
  "clientName", "contactName", "contactEmail", "projectName", "projectCode",
  "price", ...ESTIMATE_FIELDS, "includedHours", "monthlyFee", "overageRate", "startDate", "cycleLength",
])
export const isOnboardingField = (value: unknown): value is OnboardingField => FIELDS.has(value)

const minutes = (hours: number | null) => Math.round((hours ?? 0) * 60)

/** The first two steps as `onboarding.finish` takes them. Call it with a form that has no errors. */
export function workspaceArgs(form: OnboardingForm) {
  return {
    companyName: form.companyName.trim(),
    currency: form.currency,
    timezone: form.timezone,
    billRate: amountOf(form, "billRate") ?? 0,
    costRate: amountOf(form, "costRate") ?? 0,
  }
}

/** The last two steps as `onboarding.finish` and `onboarding.addFirstProject` take them. */
export function projectArgs(form: OnboardingForm) {
  return {
    clientName: form.clientName.trim(),
    ...(isFilled(form.contactName) || isFilled(form.contactEmail)
      ? { contact: { name: form.contactName.trim(), email: form.contactEmail.trim() } }
      : {}),
    name: form.projectName.trim(),
    ...(form.projectCode ? { code: form.projectCode } : {}),
    billing: billingArgs(form),
  }
}

function billingArgs(form: OnboardingForm) {
  switch (form.billingType) {
    case "t_and_m":
    case "non_billable":
      return { type: form.billingType } as const
    case "fixed":
      return {
        type: "fixed" as const,
        price: amountOf(form, "price") ?? 0,
        estimates: ESTIMATE_CATEGORIES.map((category) => ({ category, minutes: minutes(amountOf(form, estimateField(category))) }))
          .filter((estimate) => estimate.minutes > 0),
      }
    case "retainer": {
      const fee = amountOf(form, "monthlyFee")
      return {
        type: "retainer" as const,
        minutesPerMonth: minutes(amountOf(form, "includedHours")),
        ...(fee === null ? {} : { monthlyFee: fee }),
        overageRate: amountOf(form, "overageRate") ?? 0,
        startDate: form.startDate,
        cycleLength: form.rollover ? form.cycleLength : 1,
        rollover: form.rollover,
      }
    }
  }
}

export const isCurrency = (value: unknown): value is Currency => (CURRENCIES as readonly unknown[]).includes(value)
