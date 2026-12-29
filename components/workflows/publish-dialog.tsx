"use client"

import { useEffect, useId, useState, type ReactNode, type RefObject } from "react"
import { useMutation } from "convex/react"
import { ClockIcon, HistoryIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { triggerKind } from "@/components/workflows/triggers/catalog"
import type { Workflow } from "@/components/workflows/use-draft"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { FormModal, FormModalBody, FormModalDescription, FormModalFooter, FormModalHeader, FormModalTitle } from "@/components/ui/form-modal"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Skeleton } from "@/components/ui/skeleton"
import { isLasting, NAME_MAX, plural, subjectKindOf, type Trigger } from "@/convex/workflows/model"
import { useReturnFocus } from "@/lib/hooks/use-return-focus"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { toastError } from "@/lib/toast-helpers"
import { joinWords } from "@/lib/workflows/conditions"
import { SUBJECT_WORDS } from "@/lib/workflows/subjects"
import { NEW_WORKFLOW_NAME } from "@/lib/workflows/templates"

/** What the person saw when they pressed Publish: that goes live, or nothing. `saved` is its revision, null when it could not be saved. */
export type ToPublish = { trigger: Trigger; words: string; saved: Promise<number | null> }

type Props = {
  workflow: Workflow
  toPublish: ToPublish
  name: string
  onRename: (name: string) => void
  flush: () => Promise<number | null>
  /** Gets the focus once it is published: the Publish button is gone then. */
  toolbar: RefObject<HTMLElement | null>
  onClose: () => void
}

/** The last look before a draft goes live. Mounted while it is open. */
export function PublishDialog({ workflow, toPublish: { trigger, words, saved }, name, onRename, flush, toolbar, onClose }: Props) {
  const returnFocus = useReturnFocus(toolbar)
  const publish = useMutation(api.workflows.publish)
  const nameId = useId()
  // One clock and one question for as long as it is open.
  const [now] = useState(Date.now)
  const [asksName] = useState(name === NEW_WORKFLOW_NAME)
  const [includeExisting, setIncludeExisting] = useState(false)
  const [isPublishing, setIsPublishing] = useState(false)
  const revision = useSettled(saved)
  const isReplaced = typeof revision === "number" && workflow.revision > revision

  const submit = async () => {
    if (typeof revision !== "number") return
    setIsPublishing(true)
    try {
      // Its name, when it was given here.
      await flush()
      await publish({ id: workflow._id, revision, includeExisting })
      toast.success(`“${name}” is live`)
      onClose()
    } catch (error) {
      toastError(error, "Could not publish the workflow")
      setIsPublishing(false)
    }
  }

  return (
    <FormModal open onOpenChange={(open) => !open && !isPublishing && onClose()} size="md" {...returnFocus}>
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
          {isReplaced || revision === null ? (
            <Alert variant="warning">
              <TriangleAlertIcon />
              <AlertDescription>
                {isReplaced ? "Somebody changed this workflow while this was open, so it is not what you read here any more. Look at it before you publish." : "Your last changes are not saved, so there is nothing to publish yet."}
              </AlertDescription>
            </Alert>
          ) : null}
          <EmailOverlaps workflow={workflow} />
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
          {isLasting(trigger) ? <Existing what={SUBJECT_WORDS[subjectKindOf(trigger)]} workflow={workflow} now={now} hasConditions={trigger.scope.items.length > 0} value={includeExisting} onChange={setIncludeExisting} /> : null}
        </FormModalBody>
        <FormModalFooter>
          <Button variant="outline" type="button" disabled={isPublishing} onClick={onClose}>
            {isReplaced ? "Look at it" : "Not yet"}
          </Button>
          <Button type="submit" disabled={isPublishing || typeof revision !== "number" || isReplaced || !name.trim()}>
            {workflow.live ? "Publish" : "Turn it on"}
          </Button>
        </FormModalFooter>
      </form>
    </FormModal>
  )
}

/** What a promise gave; undefined until then. */
function useSettled<T>(promise: Promise<T>): T | undefined {
  const [value, setValue] = useState<T>()
  useEffect(() => {
    let isCurrent = true
    void promise.then((next) => {
      if (isCurrent) setValue(() => next)
    })
    return () => {
      isCurrent = false
    }
  }, [promise])
  return value
}

function EmailOverlaps({ workflow }: { workflow: Workflow }) {
  const { data: others = [] } = useOptionalQuery(api.workflows.emailOverlaps, { id: workflow._id })
  if (others.length === 0) return null
  return (
    <Alert variant="warning">
      <TriangleAlertIcon />
      <AlertDescription>
        {joinWords(others.map((name) => `“${name}”`), "and")} already {others.length === 1 ? "emails" : "email"} the client when this happens. They may get more than one email about it.
      </AlertDescription>
    </Alert>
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

/** What a morning check would find already, and whether it counts. */
function Existing({ what, workflow, now, hasConditions, value, onChange }: { what: string; workflow: Workflow; now: number; hasConditions: boolean; value: boolean; onChange: (value: boolean) => void }) {
  const id = useId()
  const { data: found, error } = useOptionalQuery(api.workflows.matchesNow, { id: workflow._id, now })
  if (found === undefined && !error) return <Skeleton className="h-28 rounded-lg" />
  if (found?.count === 0) return <p className="text-ui text-muted-foreground">No {what} fits right now. It starts with the next one that does.</p>
  const legend = found ? `${found.isCapped ? `${found.count}+ ${what}s fit` : `${plural(found.count, what)} ${found.count === 1 ? "fits" : "fit"}`} right now` : "What fits right now"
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
