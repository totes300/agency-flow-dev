import { ListTodoIcon } from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { ComposeIcon } from "@/components/icons/nav-icons"
import { ButtonLook } from "@/components/onboarding/preview/button-look"
import { ProjectHead, TaskGroup, TaskLine } from "@/components/onboarding/preview/project-page"
import { Value } from "@/components/onboarding/preview/value"
import { billingTypeLabel } from "@/convex/lib/billing/labels"
import { addDaysToDateString } from "@/convex/lib/todayPlan"
import { formatLongDate, formatShortDate } from "@/lib/format"
import type { OnboardingForm } from "@/lib/onboarding/form"

/** The head of the project being made; how it is billed joins once that was asked. */
function OwnProjectHead({ form, billingKnown }: { form: OnboardingForm; billingKnown: boolean }) {
  const billing = billingTypeLabel({
    billingType: form.billingType,
    rolloverEnabled: form.rollover,
    cycleLength: form.cycleLength,
  })
  return (
    <ProjectHead
      name={<Value of="projectName" text={form.projectName.trim()} placeholder="Your project" />}
      meta={[
        <Value key="code" of="projectCode" text={form.projectCode} placeholder="CODE" />,
        <Value key="client" of="clientName" text={form.clientName.trim()} placeholder="Client" />,
        ...(billingKnown ? [billing] : []),
      ]}
      tab="Tasks"
      billable={!billingKnown || form.billingType !== "non_billable"}
    />
  )
}

/** The new project with tasks like it will have. */
export function OwnProjectWithExamples({
  form,
  today,
  viewerName,
  billingKnown,
}: {
  form: OnboardingForm
  today: string
  viewerName: string
  billingKnown: boolean
}) {
  const due = (days: number) => formatShortDate(addDaysToDateString(today, days))
  return (
    <>
      <OwnProjectHead form={form} billingKnown={billingKnown} />
      <div className="shrink-0 px-6 pt-3">
        <TaskGroup category="started" count={1}>
          <TaskLine title="Kickoff call" note={due(1)} person={viewerName} />
        </TaskGroup>
        <TaskGroup category="unstarted" count={3}>
          <TaskLine title="Collect the content" note={due(6)} person={viewerName} />
          <TaskLine title="Sitemap" note={due(9)} person={viewerName} />
          <TaskLine title="First design" note={due(16)} person={viewerName} />
        </TaskGroup>
      </div>
    </>
  )
}

/** The project as they land on it: with its first task, or empty. */
export function OwnProjectReady({ form, task, viewerName }: { form: OnboardingForm; task: string; viewerName: string }) {
  const title = task.trim()
  return (
    <>
      <OwnProjectHead form={form} billingKnown />
      {title ? (
        <div className="shrink-0 px-6 pt-3">
          <TaskGroup category="unstarted" count={1}>
            <TaskLine title={<Value of="task" text={title} />} person={viewerName} />
          </TaskGroup>
        </div>
      ) : (
        <EmptyState
          icon={ListTodoIcon}
          title="No tasks yet"
          description="Create the first task of this project."
          action={
            <ButtonLook size="sm">
              <ComposeIcon data-icon="inline-start" />
              New task
            </ButtonLook>
          }
        />
      )}
    </>
  )
}

/** The Projects page of a workspace set up without one. */
export function NoProjects() {
  return (
    <EmptyState
      title="No projects yet"
      description="Create your first project to organize work and track budgets."
      action={<ButtonLook size="sm">Create project</ButtonLook>}
    />
  )
}

/** My Tasks on somebody's first day: what an invited member will find. */
export function FirstDay({ today }: { today: string }) {
  return (
    <div className="shrink-0 px-6 pt-9">
      <h2 className="text-2xl font-semibold tracking-tight">{formatLongDate(today)}</h2>
      <p className="mt-1 text-muted-foreground">What do you want to get done today?</p>
    </div>
  )
}
