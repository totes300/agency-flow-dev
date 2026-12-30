"use client"

import { useEffect, useRef, useState } from "react"
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { isTouch } from "@/components/onboarding/is-touch"
import { fieldId, useOnboardingForm } from "@/components/onboarding/use-onboarding-form"
import { useStepHistory } from "@/components/onboarding/use-step-history"
import { useWaitsForConnection } from "@/components/onboarding/use-waits-for-connection"
import type { OnboardingOrganization, OnboardingPerson } from "@/components/onboarding/types"
import { formatDateToYMD } from "@/lib/format"
import { readDraft, writeDraft } from "@/lib/onboarding/draft"
import { clearDraft, draftKey } from "@/lib/onboarding/draft-key"
import {
  emptyForm,
  firstUnfinishedStep,
  isOnboardingField,
  projectArgs,
  revealField,
  stepErrors,
  stepOfField,
  workspaceArgs,
  type FieldErrors,
  type FormStep,
} from "@/lib/onboarding/form"
import { reachableScreen, stepsToSave, type SetupPhase, type SetupScreen } from "@/lib/onboarding/steps"
import { browserTimezone } from "@/lib/onboarding/timezones"
import { extractErrorMessage } from "@/lib/toast-helpers"

const NOT_SAVED = "Something went wrong and nothing was saved. Try again."

/** Where the focus goes after a move. A new object each time, so the same place can be asked for twice. */
type FocusCue = { to: "first" | "heading" | "error" | "currency" | "billing" }

export type OnboardingProps = {
  organization: OnboardingOrganization
  person: OnboardingPerson
  /** True right before a save, so the gate keeps this page although the workspace is finished. */
  onHold: (held: boolean) => void
  /** Go into the app. */
  onLeave: (path: string) => void
}

const newForm = (companyName: string) =>
  emptyForm({
    companyName,
    timezone: browserTimezone(),
    startDate: `${formatDateToYMD(new Date()).slice(0, 7)}-01`,
  })

/** The setup of a workspace: which screen, what is typed, and saving it once. */
export function useOnboarding({ organization, person, onHold }: OnboardingProps) {
  const key = draftKey(organization.id, person.id)
  // The gate loads this page in the browser only, so what the tab kept can be the first render.
  const [draft] = useState(() => readDraft(key))
  const [saving, setSaving] = useState<"project" | "skip" | null>(null)
  const isSaving = saving !== null
  const waiting = useWaitsForConnection(isSaving)
  const fields = useOnboardingForm(() => draft?.form ?? newForm(organization.name), isSaving)
  const { form, setErrors, setFocused } = fields

  const [saved, setSaved] = useState<{ projectId: Id<"projects"> | null } | null>(null)
  const phase: SetupPhase = saved === null ? "setup" : saved.projectId === null ? "skipped" : "done"
  const [screen, setScreen] = useState<SetupScreen>(() => reachableScreen(draft?.step ?? 1, "setup", form))
  const [direction, setDirection] = useState<"on" | "back">("on")
  const [cue, setCue] = useState<FocusCue | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const isBusy = useRef(false)

  const finish = useMutation(api.onboarding.finish)
  const addFirstProject = useMutation(api.onboarding.addFirstProject)

  useEffect(() => {
    if (phase === "setup" && screen !== "ready") writeDraft(key, { step: screen, form })
  }, [key, phase, screen, form])

  function show(to: SetupScreen, focus: FocusCue["to"] = "first") {
    const order = (at: SetupScreen) => (at === "ready" ? 5 : at)
    setDirection(order(to) < order(screen) ? "back" : "on")
    setScreen(to)
    setErrors({})
    setSaveError(null)
    // A field that goes away with its step says nothing about it.
    setFocused(null)
    setCue({ to: focus })
  }

  const history = useStepHistory(screen, (target) => {
    // What is being saved is this screen's: it answers here.
    if (isSaving) return false
    const to = reachableScreen(target, phase, form)
    if (to !== target) history.replace(to)
    if (to !== screen) show(to)
    return true
  })

  function goTo(to: SetupScreen, focus?: FocusCue["to"]) {
    history.push(to)
    show(to, focus)
  }

  function goBack() {
    if (screen === "ready" || screen === 1 || isBusy.current) return
    const to: SetupScreen = phase === "skipped" && screen === 3 ? "ready" : ((screen - 1) as FormStep)
    // The entry before this one is that step already: a second one would send Back in circles.
    if (history.isPrevious(to)) window.history.back()
    else goTo(to)
  }

  /** Shows what is wrong, on the step that asks for it. */
  function refuse(step: FormStep, errors: FieldErrors) {
    if (step !== screen) goTo(step)
    setErrors(errors)
    setCue({ to: "error" })
  }

  async function save(withProject: boolean) {
    if (isBusy.current) return
    const unfinished = firstUnfinishedStep(form, stepsToSave(phase, withProject))
    if (unfinished) return refuse(unfinished, stepErrors(form, unfinished))

    isBusy.current = true
    setSaving(withProject ? "project" : "skip")
    setSaveError(null)
    onHold(true)
    try {
      const result =
        phase === "skipped"
          ? { created: true, ...(await addFirstProject({ forOrgId: organization.id, currency: form.currency, project: projectArgs(form) })) }
          : await finish({ forOrgId: organization.id, ...workspaceArgs(form), ...(withProject ? { project: projectArgs(form) } : {}) })
      clearDraft(key)
      if (!result.created) return onHold(false)
      setSaved({ projectId: result.projectId })
      history.replace("ready")
      show("ready", withProject ? "first" : "heading")
    } catch (error) {
      // Skipped before: the workspace is finished, and the page stays held for its first project.
      if (phase === "setup") onHold(false)
      const data = error instanceof ConvexError ? (error.data as { field?: unknown } | null) : null
      if (isOnboardingField(data?.field)) {
        const { field } = data
        // From the render before the save, so the form still takes it.
        fields.edit((current) => revealField(current, field))
        refuse(stepOfField(field), { [field]: extractErrorMessage(error, NOT_SAVED) })
      } else {
        setSaveError(error instanceof ConvexError ? extractErrorMessage(error, NOT_SAVED) : NOT_SAVED)
      }
    } finally {
      isBusy.current = false
      setSaving(null)
    }
  }

  function submit() {
    if (screen === "ready" || isBusy.current) return
    const errors = stepErrors(form, screen)
    if (Object.keys(errors).length > 0) return refuse(screen, errors)
    if (screen === 4) return void save(true)
    goTo((screen + 1) as FormStep)
  }

  /** "Skip for now". Once the workspace is saved there is nothing left to skip but the project. */
  function skip() {
    if (isBusy.current) return
    if (phase === "skipped") goTo("ready", "heading")
    else void save(false)
  }

  return {
    fields,
    screen,
    phase,
    projectId: saved?.projectId ?? null,
    direction,
    cue,
    saving,
    waiting,
    saveError,
    submit,
    skip,
    goBack,
    addProject: () => goTo(3),
    /** "Change" beside the client's currency. */
    changeCurrency: () => {
      if (!isBusy.current) goTo(1, "currency")
    },
    /** With the mouse, the first thing to fill in is ready to type. */
    focusBilling: () => setCue({ to: "billing" }),
  }
}

export type Setup = ReturnType<typeof useOnboarding>

/** Moves the focus where a cue says. On a touch screen a field would open the keyboard, so the heading gets it. */
export function focusFor(cue: FocusCue, page: HTMLElement) {
  const options = { preventScroll: true }
  const heading = page.querySelector<HTMLElement>("h1")
  switch (cue.to) {
    case "heading":
      return heading?.focus(options)
    case "first": {
      const first =
        page.querySelector<HTMLElement>("[role=radio][aria-checked=true]") ??
        // Not in a part that is folded away.
        page.querySelector<HTMLElement>("input:not([aria-hidden], [inert] *)")
      if (isTouch() || !first) return heading?.focus(options)
      first.focus(options)
      if (first instanceof HTMLInputElement) first.select()
      return
    }
    case "error": {
      const first = page.querySelector<HTMLElement>("[aria-invalid=true], button[data-invalid]")
      first?.focus()
      if (first instanceof HTMLInputElement) first.select()
      return
    }
    case "currency":
      // The panel opens by itself and takes the focus, except on a touch screen.
      if (isTouch()) page.querySelector<HTMLElement>(`#${fieldId("currency")}`)?.focus(options)
      return
    case "billing": {
      const first = page.querySelector<HTMLInputElement>("[data-billing-open] input:not([aria-hidden])")
      if (!isTouch() && first?.value === "") first.focus(options)
    }
  }
}
