"use client"

import { useRef, useState, type FormEvent, type ReactNode } from "react"
import { useConvex, useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { PlugIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { ChevronDownNavIcon, ClientsNavIcon } from "@/components/icons/nav-icons"
import { ConnectClaude } from "@/components/onboarding/connect-claude"
import { Fold } from "@/components/onboarding/fold"
import { InviteTeam } from "@/components/onboarding/invite-team"
import { PrimaryButton, StepActions, StepBody, StepHeading } from "@/components/onboarding/step-layout"
import type { Invitations } from "@/components/onboarding/use-invitations"
import type { Setup } from "@/components/onboarding/use-onboarding"
import { fieldId } from "@/components/onboarding/use-onboarding-form"
import { useWaitsForConnection } from "@/components/onboarding/use-waits-for-connection"
import { Button } from "@/components/ui/button"
import { FloatingField } from "@/components/ui/floating-field"
import { isFilled } from "@/lib/onboarding/form"
import { inviteSummary } from "@/lib/onboarding/invites"
import { extractErrorMessage } from "@/lib/toast-helpers"

const NOT_ADDED = "The task was not added. Try again, or clear it and open the project."

type ReadyProps = {
  setup: Setup
  task: string
  onTaskChange: (task: string) => void
  invitations: Invitations
  /** Null where this environment has no server for AI apps. */
  serverAddress: string | null
  onLeave: (path: string) => void
}

/** Saved. What is left is optional: a first task, the team, Claude. */
export function Ready(props: ReadyProps) {
  const { setup, invitations, serverAddress, onLeave } = props
  const { projectId, addProject } = setup
  const extras = <Extras invitations={invitations} serverAddress={serverAddress} />
  return (
    <>
      {projectId ? (
        <FirstTask {...props} projectId={projectId}>
          {extras}
        </FirstTask>
      ) : (
        <>
          <StepHeading title="Your workspace is ready">Add a client and a project when you like.</StepHeading>
          <StepBody>
            <form
              onSubmit={(event) => {
                event.preventDefault()
                onLeave("/projects")
              }}
            >
              <StepActions>
                <Button type="button" variant="outline" size="lg" className="h-11 flex-1 border-connector text-line" onClick={addProject}>
                  Add a project
                </Button>
                <PrimaryButton>Go to Projects</PrimaryButton>
              </StepActions>
            </form>
            {extras}
          </StepBody>
        </>
      )}
    </>
  )
}

function FirstTask({
  setup,
  projectId,
  task,
  onTaskChange,
  onLeave,
  children,
}: ReadyProps & { projectId: Id<"projects">; children: ReactNode }) {
  const convex = useConvex()
  const createTask = useMutation(api.tasks.create)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isBusy = useRef(false)
  const waiting = useWaitsForConnection(busy)
  const title = task.trim()

  async function open(event: FormEvent) {
    event.preventDefault()
    if (isBusy.current) return
    isBusy.current = true
    setBusy(true)
    setError(null)
    try {
      if (title) {
        const { me, statuses } = await convex.query(api.workspaceRefs.get, {})
        // Something to do now, so it goes to the to-do group; without a status it would land in the backlog.
        const status = statuses.find((s) => s.category === "unstarted" && s.isDefault && !s.archived)
        await createTask({ title, projectId, assigneeIds: [me], statusId: status?._id })
      }
      // Stays busy: the page is on its way out.
      onLeave(`/projects/${projectId}?tab=tasks`)
    } catch (failure) {
      isBusy.current = false
      setBusy(false)
      setError(failure instanceof ConvexError ? extractErrorMessage(failure, NOT_ADDED) : NOT_ADDED)
    }
  }

  return (
    <>
      <StepHeading title={`${setup.fields.form.projectName.trim()} is ready`}>What is the first thing to do?</StepHeading>
      <StepBody>
        <form onSubmit={open} noValidate className="flex flex-col gap-3.5">
          <div {...setup.fields.around("task")}>
            <FloatingField
              id={fieldId("task")}
              label="First task"
              placeholder="Kickoff call"
              autoComplete="off"
              maxLength={200}
              value={task}
              onValueChange={(value) => {
                onTaskChange(value)
                setError(null)
              }}
            />
          </div>
          <StepActions error={error} waiting={waiting}>
            <PrimaryButton busy={busy} busyLabel="Opening the project">
              {isFilled(task) ? "Add task and open the project" : "Open the project"}
            </PrimaryButton>
          </StepActions>
        </form>
        {children}
      </StepBody>
    </>
  )
}

/** The team and Claude, one open at a time. */
function Extras({ invitations, serverAddress }: Pick<ReadyProps, "invitations" | "serverAddress">) {
  const [open, setOpen] = useState<"team" | "claude" | null>(null)
  const teamRow = useRef<HTMLButtonElement>(null)
  const toggle = (row: "team" | "claude") => setOpen((current) => (current === row ? null : row))

  return (
    <div className="mt-2 divide-y divide-border-subtle overflow-hidden rounded-xl border border-connector bg-card">
      <ExtraRow
        id="onboarding-team"
        rowRef={teamRow}
        icon={<ClientsNavIcon className="size-4.5" />}
        title="Invite your team"
        summary={inviteSummary(invitations.invited, invitations.limit)}
        open={open === "team"}
        onToggle={() => toggle("team")}
      >
        <InviteTeam
          invitations={invitations}
          open={open === "team"}
          row={teamRow}
          onDone={() => {
            setOpen(null)
            teamRow.current?.focus()
          }}
        />
      </ExtraRow>
      {serverAddress ? (
        <ExtraRow
          id="onboarding-claude"
          icon={<PlugIcon className="mx-0.25 size-4" />}
          title="Connect Claude"
          open={open === "claude"}
          onToggle={() => toggle("claude")}
        >
          <ConnectClaude address={serverAddress} />
        </ExtraRow>
      ) : null}
    </div>
  )
}

function ExtraRow({
  id,
  rowRef,
  icon,
  title,
  summary,
  open,
  onToggle,
  children,
}: {
  id: string
  rowRef?: React.Ref<HTMLButtonElement>
  icon: ReactNode
  title: string
  summary?: string | null
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <div>
      <button
        ref={rowRef}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="group/row flex min-h-12.5 w-full cursor-pointer items-center gap-3 px-3.5 py-2.75 text-left transition-colors duration-150 outline-none hover:bg-muted-subtle focus-visible:bg-muted-subtle focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset [&>svg]:shrink-0 [&>svg]:text-muted-foreground"
      >
        {icon}
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{title}</span>
          {summary ? <span className="block truncate text-xs leading-4.25 text-muted-foreground">{summary}</span> : null}
        </span>
        <ChevronDownNavIcon className="transition-transform duration-180 ease-snap group-aria-expanded/row:rotate-180 motion-reduce:transition-none" />
      </button>
      <Fold open={open} id={id}>
        <div className="flex flex-col gap-2.5 px-3.5 pt-0.5 pb-3.5">{children}</div>
      </Fold>
    </div>
  )
}
