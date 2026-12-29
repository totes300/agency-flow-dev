"use client"

import { useState } from "react"
import { isEmailAddress } from "@/convex/lib/emails"
import type { EditedField } from "@/components/onboarding/types"
import type { FloatingFieldProps } from "@/components/ui/floating-field"
import {
  changeField,
  isFilled,
  leaveField,
  stepErrors,
  stepOfField,
  type AmountField,
  type FieldErrors,
  type OnboardingField,
  type OnboardingForm,
  type TextField,
} from "@/lib/onboarding/form"

export const fieldId = (field: OnboardingField | "task") => `onboarding-${field.replace(".", "-").toLowerCase()}`

/** Fields that show a tick once they are fine. The numbers have nothing to confirm. */
const TICKED: Partial<Record<OnboardingField, (value: string) => boolean>> = {
  companyName: isFilled,
  clientName: isFilled,
  projectName: isFilled,
  contactName: isFilled,
  contactEmail: (value) => isEmailAddress(value.trim()),
}

/** A contact is a name and an address together, so changing one can settle the message at the other. */
const withPartner = (field: OnboardingField): OnboardingField[] =>
  field === "contactName" || field === "contactEmail" ? ["contactName", "contactEmail"] : [field]

/**
 * What somebody typed, what is wrong with it, and which field they are in.
 * Locked while it is being saved: a change would show, and not be saved.
 */
export function useOnboardingForm(start: () => OnboardingForm, isLocked: boolean) {
  const [form, setForm] = useState(start)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [focused, setFocused] = useState<EditedField | null>(null)

  /** Changes the form; the messages of these fields no longer hold. */
  function edit(change: (form: OnboardingForm) => OnboardingForm, fields: OnboardingField[] = []) {
    if (isLocked) return
    setForm(change)
    if (fields.some((field) => errors[field])) {
      setErrors((current) => ({ ...current, ...Object.fromEntries(fields.map((field) => [field, undefined])) }))
    }
  }

  /** Only what somebody has typed is judged when they leave it. An empty field is judged on Continue. */
  function leave(field: TextField | AmountField) {
    setFocused(null)
    const left = leaveField(form, field)
    if (left !== form) setForm(left)
    if (errors[field] || !isFilled(left[field])) return
    const error = stepErrors(left, stepOfField(field))[field]
    if (error) setErrors((current) => ({ ...current, [field]: error }))
  }

  /** The props of a text or amount field. */
  function field(name: TextField | AmountField) {
    return {
      id: fieldId(name),
      value: form[name],
      error: errors[name],
      good: TICKED[name]?.(form[name]) ?? false,
      onValueChange: (value) => edit((current) => changeField(current, name, value), withPartner(name)),
      onFocus: () => setFocused(name),
      onBlur: () => leave(name),
    } satisfies Partial<FloatingFieldProps>
  }

  /** For the wrapper of a field that opens a panel: focus in the panel counts too. */
  function around(name: EditedField) {
    return { onFocus: () => setFocused(name), onBlur: () => setFocused(null) }
  }

  return { form, errors, setErrors, focused, setFocused, edit, field, around }
}

export type OnboardingFormState = ReturnType<typeof useOnboardingForm>
