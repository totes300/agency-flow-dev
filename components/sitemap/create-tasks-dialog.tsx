"use client"

import { useEffect, useId, useRef, useState } from "react"
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { JobSetup, SitemapView } from "@/convex/sitemap/read"
import { createAllPageTasks } from "@/components/sitemap/create-page-tasks"
import { taskState } from "@/components/sitemap/sitemap-tree"
import { plural } from "@/components/task-view/use-set-status"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { FormModal, FormModalBody, FormModalDescription, FormModalFooter, FormModalHeader, FormModalTitle } from "@/components/ui/form-modal"
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { UserAvatar } from "@/components/user-avatar"
import { docLabel } from "@/lib/docs/places"
import { extractErrorMessage, toastError } from "@/lib/toast-helpers"

type Props = { projectId: Id<"projects">; sitemap: SitemapView; onClose: () => void; onCreated: () => void }

/** Who does each job and from which playbook, then the tasks (docs/prd-project-start.md §5). */
export function CreateTasksDialog({ open, ...props }: Props & { open: boolean }) {
  return (
    <FormModal open={open} onOpenChange={(next) => !next && props.onClose()}>
      {open ? <Setup {...props} /> : null}
    </FormModal>
  )
}

function Setup(props: Props) {
  const jobs = useQuery(api.sitemap.pages.jobs, {})
  const playbooks = useQuery(api.playbooks.list, {})
  const people = useQuery(api.workspaceRefs.get, {})
  const startPlaybooks = useMutation(api.playbooks.startFirst)
  const [asked, setAsked] = useState(false)

  // The first ones ever: they come filled in for each job.
  const unstarted = playbooks === null
  useEffect(() => {
    if (unstarted) void startPlaybooks({}).catch(() => {}).then(() => setAsked(true))
  }, [unstarted, startPlaybooks])

  const ready = jobs && people && (playbooks || asked)
  return ready ? <JobsForm {...props} remembered={jobs} playbooks={playbooks?.playbooks ?? []} members={people.members} /> : <Waiting {...props} />
}

const NONE = "none"
/** Job, playbook, person; on a phone the job stands above the two. */
const ROW_CLASS = "grid grid-cols-2 items-center gap-2 sm:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)]"

function JobsForm({
  projectId,
  sitemap,
  onClose,
  onCreated,
  remembered,
  playbooks,
  members,
}: Props & {
  remembered: JobSetup[]
  playbooks: NonNullable<FunctionReturnType<typeof api.playbooks.list>>["playbooks"]
  members: FunctionReturnType<typeof api.workspaceRefs.get>["members"]
}) {
  const id = useId()
  const createTasks = useMutation(api.sitemap.pages.createTasks)
  const [setups, setSetups] = useState(remembered)
  const [made, setMade] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  // As it was on opening: the list shrinks while the tasks are made.
  const [total, setTotal] = useState(() => taskState(sitemap.pages, sitemap.jobs.length).missingTasks)
  const pending = made !== null
  // Closed while the tasks are made: no more after the present ones, and nobody is taken to Tasks.
  const closed = useRef(false)
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
    }
  }, [])

  const agents = members.filter((member) => member.isAgent && setups.some((job) => job.assigneeId === member._id)).map((member) => member.name)

  const set = (key: string, change: Partial<JobSetup>) => setSetups((now) => now.map((job) => (job.key === key ? { ...job, ...change } : job)))
  const submit = async () => {
    if (pending) return
    setTotal(taskState(sitemap.pages, sitemap.jobs.length).missingTasks)
    setMade(0)
    setError(null)
    try {
      await createAllPageTasks((jobs) => createTasks({ projectId, jobs }), setups, setMade, () => closed.current)
      if (!closed.current) onCreated()
    } catch (err) {
      if (closed.current) return toastError(err, "Not every task could be created")
      setError(extractErrorMessage(err, "Not every task could be created. Press Create to go on."))
      setMade(null)
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <Head sitemap={sitemap} total={pending ? total : undefined} />
      <FormModalBody>
        <div className="flex flex-col gap-2 max-sm:gap-4">
          <div aria-hidden className={`${ROW_CLASS} text-xs text-muted-foreground max-sm:hidden`}>
            <span />
            <span>Playbook</span>
            <span>Person</span>
          </div>
          {sitemap.jobs.map((job) => {
            const setup = setups.find((s) => s.key === job.key)
            return (
              <div key={job.key} role="group" aria-labelledby={`${id}-${job.key}`} className={ROW_CLASS}>
                <span id={`${id}-${job.key}`} className="text-sm font-medium max-sm:col-span-2">
                  {job.name}
                </span>
                <Select disabled={pending} value={setup?.playbookId ?? NONE} onValueChange={(next) => set(job.key, { playbookId: next === NONE ? undefined : (next as Id<"docs">) })}>
                  <SelectTrigger aria-label={`Playbook for ${job.name}`} className="min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {playbooks
                      .filter((playbook) => playbook.usable)
                      .map((playbook) => (
                        <SelectItem key={playbook._id} value={playbook._id}>
                          {docLabel(playbook)}
                        </SelectItem>
                      ))}
                    <SelectSeparator />
                    <SelectItem value={NONE}>No playbook</SelectItem>
                  </SelectContent>
                </Select>
                <Select disabled={pending} value={setup?.assigneeId ?? NONE} onValueChange={(next) => set(job.key, { assigneeId: next === NONE ? undefined : (next as Id<"users">) })}>
                  <SelectTrigger aria-label={`Person for ${job.name}`} className="min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {members.map((member) => (
                      <SelectItem key={member._id} value={member._id}>
                        <UserAvatar size="xs" name={member.name} imageUrl={member.imageUrl} isAgent={member.isAgent} />
                        <span className="truncate">{member.name}</span>
                      </SelectItem>
                    ))}
                    <SelectSeparator />
                    <SelectItem value={NONE}>No one</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )
          })}
        </div>
        {agents.length > 0 ? (
          <p className="text-xs text-muted-foreground">An agent always works with a person: you will be on the tasks of {new Intl.ListFormat("en").format(agents)} too.</p>
        ) : null}
        {error ? <FieldError>{error}</FieldError> : null}
      </FormModalBody>
      <FormModalFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Spinner /> : null}
          <span className="tabular-nums">{pending ? `${made} of ${total}` : "Create"}</span>
        </Button>
      </FormModalFooter>
    </form>
  )
}

function Head({ sitemap, total }: { sitemap: SitemapView; total?: number }) {
  const { unmade, missingTasks } = taskState(sitemap.pages, sitemap.jobs.length)
  const names = unmade.map((page) => page.name)
  const some = total === undefined && names.length <= 3 && names.length < sitemap.pages.length
  return (
    <FormModalHeader>
      <FormModalTitle>Create {plural(total ?? missingTasks, "task")}</FormModalTitle>
      <FormModalDescription>
        {some ? `For ${new Intl.ListFormat("en").format(names)}. ` : ""}Nobody is notified.
      </FormModalDescription>
    </FormModalHeader>
  )
}

function Waiting({ sitemap }: Props) {
  return (
    <>
      <Head sitemap={sitemap} />
      <div className="flex flex-col gap-2 pb-6">
        {sitemap.jobs.map((job) => (
          <Skeleton key={job.key} className="h-10" />
        ))}
      </div>
    </>
  )
}
