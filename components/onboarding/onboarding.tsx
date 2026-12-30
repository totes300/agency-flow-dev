"use client"

import { useLayoutEffect, useRef, useState } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { COLUMN, OnboardingFrame } from "@/components/onboarding/frame"
import { OnboardingInvoice, OnboardingPreview } from "@/components/onboarding/preview/onboarding-preview"
import { Ready } from "@/components/onboarding/ready"
import { StepAgency } from "@/components/onboarding/step-agency"
import { StepBilling } from "@/components/onboarding/step-billing"
import { StepHeading } from "@/components/onboarding/step-layout"
import { StepProject } from "@/components/onboarding/step-project"
import { StepRates } from "@/components/onboarding/step-rates"
import type { OnboardingOrganization, OnboardingPerson, OnboardingPreviewProps } from "@/components/onboarding/types"
import { useInvitations } from "@/components/onboarding/use-invitations"
import { focusFor, useOnboarding, type OnboardingProps } from "@/components/onboarding/use-onboarding"
import { shakeField } from "@/components/ui/floating-field"
import { emptyForm } from "@/lib/onboarding/form"
import { cn } from "@/lib/utils"

const STEPS = { 1: StepAgency, 2: StepRates, 3: StepProject, 4: StepBilling }

/** The setup of a new workspace (docs/prd-onboarding.md). */
export function Onboarding(props: OnboardingProps) {
  const setup = useOnboarding(props)
  const { screen, fields, phase, direction, cue, submit } = setup
  const [task, setTask] = useState("")
  // Here, so who was invited is still known after "Add a project".
  const invitations = useInvitations()
  const { isAuthenticated } = useConvexAuth()
  const serverAddress = useQuery(api.connectedApps.serverAddress, isAuthenticated ? {} : "skip") ?? null

  const page = useRef<HTMLDivElement>(null)
  const announcer = useRef<HTMLParagraphElement>(null)
  const shownScreen = useRef(screen)
  useLayoutEffect(() => {
    if (!cue || !page.current) return
    if (shownScreen.current !== screen) {
      shownScreen.current = screen
      window.scrollTo(0, 0)
      // The focus lands in a field, past the heading that says where this is.
      if (announcer.current) announcer.current.textContent = page.current.querySelector("h1")?.textContent ?? null
    }
    focusFor(cue, page.current)
    if (cue.to === "error") shakeField(document.activeElement)
  }, [cue, screen])

  const previewProps: OnboardingPreviewProps = {
    screen,
    form: fields.form,
    task,
    skipped: phase === "skipped",
    field: fields.focused,
    viewerName: props.person.name,
  }
  const Step = screen === "ready" ? null : STEPS[screen]

  return (
    <OnboardingFrame
      step={screen === "ready" ? undefined : screen}
      isSaving={setup.saving !== null}
      personName={props.person.name}
      preview={<OnboardingPreview {...previewProps} />}
      invoice={<OnboardingInvoice {...previewProps} />}
    >
      <p ref={announcer} role="status" className="sr-only" />
      {/* Keyed by screen, so each one comes in from its side. */}
      <main
        key={screen}
        ref={page}
        // The open currency panel stands at its field, so that step must not move under it.
        className={cn(COLUMN, cue?.to === "currency" ? "[--from:0px]" : direction === "back" ? "[--from:-14px]" : "[--from:14px]")}
      >
        {Step ? (
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              submit()
            }}
          >
            <Step setup={setup} />
          </form>
        ) : (
          <Ready
            setup={setup}
            task={task}
            onTaskChange={setTask}
            invitations={invitations}
            serverAddress={serverAddress}
            onLeave={props.onLeave}
          />
        )}
      </main>
    </OnboardingFrame>
  )
}

const NOTHING_TYPED = { task: "", skipped: false, field: null } as const

/** What an invited member sees until an admin has finished the setup. */
export function AlmostThere({ organization, person }: { organization: OnboardingOrganization; person: OnboardingPerson }) {
  const [form] = useState(() => emptyForm({ companyName: organization.name, timezone: "UTC", startDate: "" }))
  return (
    <OnboardingFrame
      personName={person.name}
      preview={<OnboardingPreview {...NOTHING_TYPED} screen="waiting" form={form} viewerName={person.name} />}
    >
      <main className={COLUMN}>
        <StepHeading title="Almost there">
          {`Your admin is still setting up ${organization.name}. This page opens by itself when it is ready.`}
        </StepHeading>
      </main>
    </OnboardingFrame>
  )
}
