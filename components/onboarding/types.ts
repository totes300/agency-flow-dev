import type { OnboardingField, OnboardingForm } from "@/lib/onboarding/form"

/** The screens of the setup, in order; `waiting` is what an invited member sees until it is done. */
export type OnboardingScreen = 1 | 2 | 3 | 4 | "ready" | "waiting"

/** What the preview beside the questions draws. It only reads; it never takes focus. */
export type OnboardingPreviewProps = {
  screen: OnboardingScreen
  form: OnboardingForm
  /** The first task typed on Ready. */
  task: string
  /** Ready after "Skip for now": there is no project to show. */
  skipped: boolean
  /** The field being edited: the preview marks the value it changes. */
  field: OnboardingField | "task" | null
  /** The signed-in person, for the sidebar and the avatars. */
  viewerName: string
}

export type OnboardingPerson = { id: string; name: string }
export type OnboardingOrganization = { id: string; name: string }
