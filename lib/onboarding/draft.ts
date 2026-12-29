import { CURRENCIES } from "@/convex/lib/constants"
import {
  BILLING_TYPES,
  MAX_CYCLE,
  MIN_CYCLE,
  emptyForm,
  isCurrency,
  type FormStep,
  type KeptPrices,
  type OnboardingForm,
} from "@/lib/onboarding/form"

/**
 * The unfinished setup, kept in this tab only so a reload loses nothing. It is
 * read as something anybody could have written: a draft that does not fit the
 * form of today is dropped, never repaired.
 */

export type OnboardingDraft = { step: FormStep; form: OnboardingForm }

/** Raise it when a field keeps its type but changes its meaning. */
const VERSION = 1

/** One draft per person and organization: switching carries nothing over. */
export const draftKey = (organizationId: string, personId: string) => `onboarding:draft:${organizationId}:${personId}`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Every key of `shape` is there, with a value of the same type. */
const hasShape = (value: unknown, shape: object): value is Record<string, unknown> =>
  isRecord(value) && Object.entries(shape).every(([key, example]) => typeof value[key] === typeof example)

const FORM_SHAPE = emptyForm({ companyName: "", timezone: "", startDate: "" })
const KEPT_SHAPE: KeptPrices = { billRate: "", costRate: "", price: "", monthlyFee: "", overageRate: "", overageEdited: false }

function isForm(value: unknown): value is OnboardingForm {
  if (!hasShape(value, FORM_SHAPE)) return false
  const { currency, billingType, timezone, startDate, cycleLength, keptPrices } = value
  return (
    isCurrency(currency) &&
    (BILLING_TYPES as readonly unknown[]).includes(billingType) &&
    timezone !== "" &&
    /^(\d{4}-\d{2}-\d{2})?$/.test(String(startDate)) &&
    Number.isInteger(cycleLength) &&
    Number(cycleLength) >= MIN_CYCLE &&
    Number(cycleLength) <= MAX_CYCLE &&
    isRecord(keptPrices) &&
    CURRENCIES.every((code) => keptPrices[code] === undefined || hasShape(keptPrices[code], KEPT_SHAPE))
  )
}

export function parseDraft(text: string | null): OnboardingDraft | null {
  if (!text) return null
  try {
    const value: unknown = JSON.parse(text)
    if (!isRecord(value) || value.version !== VERSION) return null
    const { step, form } = value
    return (step === 1 || step === 2 || step === 3 || step === 4) && isForm(form) ? { step, form } : null
  } catch {
    return null
  }
}

export const formatDraft = (draft: OnboardingDraft): string => JSON.stringify({ version: VERSION, ...draft })

// Blocked or full storage: the setup works the same, only a reload starts over.

export function readDraft(key: string): OnboardingDraft | null {
  try {
    return parseDraft(window.sessionStorage.getItem(key))
  } catch {
    return null
  }
}

export function writeDraft(key: string, draft: OnboardingDraft): void {
  try {
    window.sessionStorage.setItem(key, formatDraft(draft))
  } catch {}
}

export function clearDraft(key: string): void {
  try {
    window.sessionStorage.removeItem(key)
  } catch {}
}
