"use client"

import { useId } from "react"
import { useMutation } from "convex/react"
import { TriangleAlertIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { useEditorContext } from "@/components/workflows/editor-context"
import { PersonItems } from "@/components/workflows/fields/person-items"
import { PanelBody, PanelHeader } from "@/components/workflows/panel/panel"
import type { Workflow } from "@/components/workflows/use-draft"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { NAME_MAX } from "@/convex/workflows/model"
import { formatFullTimestamp } from "@/lib/format"
import { toastError } from "@/lib/toast-helpers"
import type { PlacedProblem } from "@/lib/workflows/problems"

/** The workflow itself: what it does in plain words, what is missing, its name and owner. */
export function Overview({
  workflow,
  isLive,
  words,
  problems,
  onFix,
  name,
  onRename,
}: {
  workflow: Workflow
  /** What is live is shown, not the draft. */
  isLive: boolean
  words: string
  problems: readonly PlacedProblem[]
  onFix: (at: PlacedProblem["at"]) => void
  name: string
  onRename: (name: string) => void
}) {
  const id = useId()
  const { live } = workflow
  return (
    <>
      <PanelHeader title={isLive ? "Live now, in plain words" : "In plain words"} />
      <PanelBody>
        <p className="text-sm leading-relaxed break-words">{words}</p>
        {problems.length > 0 ? (
          <section aria-label="To finish before you publish" className="flex flex-col gap-1">
            <h3 className="text-sm font-medium">To finish before you publish</h3>
            <ul>
              {problems.map(({ at, message }, i) => (
                <li key={i}>
                  <button type="button" onClick={() => onFix(at)} className="-mx-2 flex w-full items-start gap-2 rounded-md px-2 py-1 text-left text-ui text-warning transition-colors hover:bg-muted focus-ring">
                    <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                    {message}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <Separator />
        {isLive ? null : (
          <Field data-invalid={!name.trim() || undefined}>
            <FieldLabel htmlFor={id}>Name</FieldLabel>
            <Input id={id} value={name} maxLength={NAME_MAX} aria-invalid={!name.trim() || undefined} onChange={(event) => onRename(event.target.value)} />
            {name.trim() ? null : <FieldDescription>Without a name it keeps “{workflow.name}”.</FieldDescription>}
          </Field>
        )}
        <OwnerField workflow={workflow} />
        <Separator />
        <p className="text-xs text-muted-foreground">
          {live
            ? `Version ${live.number}, published by ${live.publishedBy.name} (${formatFullTimestamp(live.publishedAt)}). Runs that already started finish on the version they started with.`
            : "Nothing runs until you publish it."}
        </p>
      </PanelBody>
    </>
  )
}

function OwnerField({ workflow }: { workflow: Workflow }) {
  const id = useId()
  const { refs } = useEditorContext()
  const update = useMutation(api.workflows.update).withOptimisticUpdate((store, { id, ownerId }) => {
    const open = store.getQuery(api.workflows.get, { id })
    const member = refs.members.find(({ _id }) => _id === ownerId)
    if (open && member) store.setQuery(api.workflows.get, { id }, { ...open, owner: { id: member._id, name: member.name, imageUrl: member.imageUrl } })
  })
  const admins = refs.members.filter((member) => member.role === "admin" && !member.isAgent)
  const pick = async (picked: string) => {
    const owner = admins.find(({ _id }) => _id === picked)
    if (!owner) return
    try {
      await update({ id: workflow._id, ownerId: owner._id })
    } catch (error) {
      toastError(error, "Could not change the owner")
    }
  }
  const isGone = !admins.some(({ _id }) => _id === workflow.owner.id)
  return (
    <Field>
      <FieldLabel htmlFor={id}>Owner</FieldLabel>
      <Select value={isGone ? "" : workflow.owner.id} onValueChange={(picked) => void pick(picked)}>
        <SelectTrigger id={id}>
          <SelectValue placeholder="Choose an admin" />
        </SelectTrigger>
        <SelectContent>
          <PersonItems members={admins} />
        </SelectContent>
      </Select>
      <FieldDescription>
        {isGone ? `${workflow.owner.name} is not an admin any more, so its steps cannot run. Choose somebody else.` : "The steps are done in the owner’s name, and the owner hears about it when a run fails."}
      </FieldDescription>
    </Field>
  )
}
