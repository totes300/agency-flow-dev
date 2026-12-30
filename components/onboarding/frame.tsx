"use client"

import type { ReactNode } from "react"
import { useClerk } from "@clerk/nextjs"
import { TextButton } from "@/components/onboarding/step-layout"
import { SwitchWorkspace } from "@/components/onboarding/switch-workspace"
import { STEP_COUNT } from "@/lib/onboarding/steps"

/** One sheet: the questions on the left, the app itself on the right. */
export function OnboardingFrame({
  step,
  isSaving = false,
  personName,
  preview,
  invoice,
  children,
}: {
  /** Without it there is no progress to show. */
  step?: number
  /** What is being saved belongs to this workspace, so there is no way to another one meanwhile. */
  isSaving?: boolean
  personName: string
  preview: ReactNode
  invoice?: ReactNode
  children: ReactNode
}) {
  const { signOut } = useClerk()
  return (
    <div className="flex min-h-svh flex-col bg-sidebar text-sm">
      {/* Not `surface-float`: the app in the preview keeps its own page grey. */}
      <div className="m-2 grid flex-1 grid-cols-1 rounded-xl bg-card shadow-xs ring-1 ring-border min-[921px]:grid-cols-[minmax(464px,5fr)_minmax(0,7fr)]">
        <div className="surface-raised flex min-w-0 flex-col p-5 min-[921px]:px-8 min-[921px]:pt-6">
          <header className="flex items-center justify-between">
            <span className="text-line font-semibold tracking-tight">Agency Flow</span>
            {step ? <Progress step={step} /> : null}
          </header>
          {children}
          {invoice}
          <footer className="mt-auto flex items-baseline gap-3 text-ui text-muted-foreground">
            <span className="min-w-0 truncate">{personName}</span>
            <SwitchWorkspace disabled={isSaving} />
            <TextButton className="text-ui leading-5 pointer-coarse:-my-3 pointer-coarse:py-3" onClick={() => void signOut({ redirectUrl: "/" })}>
              Sign out
            </TextButton>
          </footer>
        </div>
        {preview}
      </div>
    </div>
  )
}

/** The heading says it to a screen reader. */
function Progress({ step }: { step: number }) {
  return (
    <div aria-hidden="true" className="flex items-center gap-1">
      <span className="mr-2 text-ui text-muted-foreground tabular-nums">{`Step ${step} of ${STEP_COUNT}`}</span>
      {Array.from({ length: STEP_COUNT }, (_, index) => (
        <span key={index} className="h-1 w-5 overflow-hidden rounded-full bg-accent">
          <span
            data-done={index < step || undefined}
            className="block h-full origin-left scale-x-0 bg-primary transition-transform duration-300 ease-snap data-done:scale-x-100 motion-reduce:transition-none"
          />
        </span>
      ))}
    </div>
  )
}

/** The column the questions stand in. */
export const COLUMN =
  "mx-auto mt-8 mb-7 w-full max-w-100 min-[921px]:mt-[clamp(20px,50vh_-_336px,220px)] min-[921px]:[@media(max-height:840px)]:mb-3"
