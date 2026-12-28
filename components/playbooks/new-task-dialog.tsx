"use client"

import { useId, useState } from "react"
import { useMutation, useQuery } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { peopleFirst } from "@/components/tasks/assignees"
import { AssigneePicker, ProjectPicker, projectPickerLabel } from "@/components/tasks/task-property-pickers"
import { Button } from "@/components/ui/button"
import { DatePicker } from "@/components/ui/date-picker"
import { Field, FieldError, FieldLabel, FieldTitle } from "@/components/ui/field"
import { FormModal, FormModalBody, FormModalDescription, FormModalFooter, FormModalHeader, FormModalTitle } from "@/components/ui/form-modal"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { docLabel } from "@/lib/docs/places"
import { formatDateToYMDOrUndefined } from "@/lib/format"
import { useTaskDetailNav } from "@/lib/hooks/use-task-detail-nav"
import { extractErrorMessage } from "@/lib/toast-helpers"

export type PlaybookRef = { _id: Id<"docs">; title: string }

type Props = { playbook: PlaybookRef; onClose: () => void }

/** A task with a copy of the playbook's text (docs/prd-project-start.md §5). */
export function NewPlaybookTaskDialog({ open, ...props }: Props & { open: boolean }) {
  return (
    <FormModal size="lg" open={open} onOpenChange={(next) => !next && props.onClose()}>
      {/* Remounts per open, so the form starts from the playbook as it is now. */}
      {open ? <TaskForm {...props} /> : null}
    </FormModal>
  )
}

function TaskForm({ playbook, onClose }: Props) {
  const id = useId()
  const createTask = useMutation(api.playbooks.createTask)
  const openTask = useTaskDetailNav()
  const refs = useQuery(api.workspaceRefs.get, {})
  const [projectId, setProjectId] = useState<Id<"projects">>()
  const [title, setTitle] = useState(playbook.title)
  const [assigneeIds, setAssigneeIds] = useState<Id<"users">[]>([])
  const [due, setDue] = useState<Date>()
  const [noProject, setNoProject] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const projects = (refs?.projects ?? [])
    .filter((p) => !p.archived)
    .map((p) => {
      const client = refs?.clients.find((c) => c._id === p.clientId)
      return { _id: p._id, name: p.name, clientName: client?.name ?? "", clientPrefix: client?.prefix ?? undefined, clientUsePrefix: client?.usePrefix }
    })
  const project = projects.find((p) => p._id === projectId)
  const members = refs?.members ?? []

  const submit = async () => {
    if (pending) return
    if (!projectId) return setNoProject(true)
    setPending(true)
    setError(null)
    try {
      const taskId = await createTask({ docId: playbook._id, projectId, title, assigneeIds, dueDate: formatDateToYMDOrUndefined(due) })
      onClose()
      toast.success("Task created", { action: { label: "Open task", onClick: () => openTask(taskId) } })
    } catch (err) {
      setError(extractErrorMessage(err, "The task could not be created"))
      setPending(false)
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <FormModalHeader>
        <FormModalTitle>New task from playbook</FormModalTitle>
        <FormModalDescription>“{docLabel(playbook)}” is copied into the task. Later changes to the playbook do not reach it.</FormModalDescription>
      </FormModalHeader>
      <FormModalBody>
        <Field aria-labelledby={`${id}-project`} data-invalid={noProject || undefined}>
          <FieldTitle id={`${id}-project`}>Project</FieldTitle>
          {/* A long client and project name wraps on a phone. */}
          <div className="*:h-auto *:min-h-7 *:max-w-full *:whitespace-normal">
            {refs ? (
              <ProjectPicker
                projects={projects}
                value={projectId}
                onChange={(next) => {
                  setProjectId(next)
                  setNoProject(false)
                }}
                selectedLabel={project ? projectPickerLabel(project) : undefined}
              />
            ) : (
              <Skeleton className="w-36" />
            )}
          </div>
          {noProject ? <FieldError>Choose a project.</FieldError> : null}
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-title`}>Title</FieldLabel>
          <Input id={`${id}-title`} value={title} maxLength={500} placeholder={docLabel(playbook)} onChange={(event) => setTitle(event.target.value)} />
        </Field>
        <Field aria-labelledby={`${id}-assignee`}>
          <FieldTitle id={`${id}-assignee`}>Assignee</FieldTitle>
          <div>
            {refs ? (
              <AssigneePicker
                members={members}
                value={assigneeIds}
                onChange={setAssigneeIds}
                selected={peopleFirst(members.filter((m) => assigneeIds.includes(m._id)))}
                me={refs.me}
              />
            ) : (
              <Skeleton className="h-7 w-28" />
            )}
          </div>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-due`}>Due date</FieldLabel>
          <DatePicker id={`${id}-due`} value={due} onChange={setDue} placeholder="No date" />
        </Field>
        {error ? <FieldError>{error}</FieldError> : null}
      </FormModalBody>
      <FormModalFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Spinner /> : null}
          Create task
        </Button>
      </FormModalFooter>
    </form>
  )
}
