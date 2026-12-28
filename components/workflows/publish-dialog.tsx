"use client"

import { useId, useState, type ReactNode } from "react"
import { useMutation } from "convex/react"
import { ClockIcon, HistoryIcon, type LucideIcon } from "lucide-react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { triggerKind } from "@/components/workflows/triggers/catalog"
import type { Workflow } from "@/components/workflows/use-draft"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { FormModal, FormModalBody, FormModalDescription, FormModalFooter, FormModalHeader, FormModalTitle } from "@/components/ui/form-modal"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Skeleton } from "@/components/ui/skeleton"
import { isDaily, NAME_MAX, plural, type Trigger } from "@/convex/workflows/model"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { toastError } from "@/lib/toast-helpers"
import { NEW_WORKFLOW_NAME } from "@/lib/workflows/templates"

type Props = { workflow: Workflow; trigger: Trigger; words: string; name: string; onRename: (name: string) => void; flush: () => Promise<number | null>; onClose: () => void }

/** The last look before a draft goes live. Mounted while it is open. */
export function PublishDialog({ workflow, trigger, words, name, onRename, flush, onClose }: Props) {
  const publish = useMutation(api.workflows.publish)
  const nameId = useId()
  // One clock and one question for as long as it is open.
  const [now] = useState(Date.now)
  const [asksName] = useState(name === NEW_WORKFLOW_NAME)
  const [includeExisting, setIncludeExisting] = useState(false)
  const [isPublishing, setIsPublishing] = useState(false)

  const submit = async () => {
    setIsPublishing(true)
    try {
      const revision = await flush()
      if (revision === null) throw new Error("Your last changes could not be saved, so nothing was published. Try again.")
      await publish({ id: workflow._id, revision, includeExisting })
      toast.success(`“${name}” is live`)
      onClose()
    } catch (error) {
      toastError(error, "Could not publish the workflow")
      setIsPublishing(false)
    }
  }

  return (
    <FormModal open onOpenChange={(open) => !open && !isPublishing && onClose()} size="md">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <FormModalHeader>
          <FormModalTitle>{workflow.live ? "Publish your changes?" : "Turn this on?"}</FormModalTitle>
          <FormModalDescription className="leading-relaxed break-words">{words}</FormModalDescription>
        </FormModalHeader>
        <FormModalBody>
          {asksName ? (
            <Field>
              <FieldLabel htmlFor={nameId}>Name</FieldLabel>
              <Input id={nameId} required maxLength={NAME_MAX} value={name} onFocus={(event) => event.target.select()} onChange={(event) => onRename(event.target.value)} />
            </Field>
          ) : null}
          <ul className="flex flex-col gap-2 text-ui text-muted-foreground">
            <Fact icon={ClockIcon}>{triggerKind(trigger.type).when}.</Fact>
            {workflow.live ? <Fact icon={HistoryIcon}>Runs that already started finish the way they were.</Fact> : null}
          </ul>
          {isDaily(trigger) ? <ExistingTasks workflow={workflow} now={now} hasConditions={trigger.scope.items.length > 0} value={includeExisting} onChange={setIncludeExisting} /> : null}
        </FormModalBody>
        <FormModalFooter>
          <Button variant="outline" type="button" disabled={isPublishing} onClick={onClose}>
            Not yet
          </Button>
          <Button type="submit" disabled={isPublishing || !name.trim()}>
            {workflow.live ? "Publish" : "Turn it on"}
          </Button>
        </FormModalFooter>
      </form>
    </FormModal>
  )
}

function Fact({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <Icon className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </li>
  )
}

/** The tasks a morning check would find already, and whether they count. */
function ExistingTasks({ workflow, now, hasConditions, value, onChange }: { workflow: Workflow; now: number; hasConditions: boolean; value: boolean; onChange: (value: boolean) => void }) {
  const id = useId()
  const { data: found, error } = useOptionalQuery(api.workflows.matchesNow, { id: workflow._id, now })
  if (found === undefined && !error) return <Skeleton className="h-28 rounded-lg" />
  if (found?.count === 0) return <p className="text-ui text-muted-foreground">No task fits right now. It starts with the next one that does.</p>
  const legend = found ? `${found.isCapped ? `${found.count}+ tasks fit` : `${plural(found.count, "task")} ${found.count === 1 ? "fits" : "fit"}`} right now` : "Tasks that fit right now"
  return (
    <FieldSet>
      <FieldLegend variant="label">{legend}</FieldLegend>
      {hasConditions && found ? <FieldDescription>Counted before the “Only for” conditions, so fewer may start.</FieldDescription> : null}
      <RadioGroup value={value ? "all" : "new"} onValueChange={(next) => onChange(next === "all")}>
        <Field orientation="horizontal">
          <RadioGroupItem id={`${id}-new`} value="new" />
          <FieldLabel htmlFor={`${id}-new`} className="font-normal">
            Only new ones from now on
          </FieldLabel>
        </Field>
        <Field orientation="horizontal">
          <RadioGroupItem id={`${id}-all`} value="all" />
          <FieldLabel htmlFor={`${id}-all`} className="font-normal">
            Start for these too, right away
          </FieldLabel>
        </Field>
      </RadioGroup>
    </FieldSet>
  )
}
