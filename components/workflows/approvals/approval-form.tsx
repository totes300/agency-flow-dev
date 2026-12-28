"use client"

import { useId, useState } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { SUBJECT_MAX, TEXT_MAX } from "@/convex/workflows/model"
import { toastError } from "@/lib/toast-helpers"
import type { Approval } from "@/lib/workflows/approvals"

/** Other words for this one email; the workflow keeps its own. */
export function ApprovalForm({ approval, onDone }: { approval: Approval; onDone: () => void }) {
  const fieldId = useId()
  const edit = useMutation(api.workflowMessages.edit)
  // What was on the screen when the change began.
  const [revision] = useState(approval.revision)
  const [subject, setSubject] = useState(approval.content.subject)
  const [text, setText] = useState(approval.content.text)
  const [isSaving, setIsSaving] = useState(false)

  // Saving raises it too, a moment before the answer is here.
  const isReplaced = approval.revision !== revision && !isSaving

  const save = async () => {
    setIsSaving(true)
    try {
      await edit({ id: approval._id, revision, subject, text })
      onDone()
    } catch (error) {
      toastError(error, "Could not save the email")
      setIsSaving(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <Field>
        <FieldLabel htmlFor={`${fieldId}-subject`}>Subject</FieldLabel>
        <Input id={`${fieldId}-subject`} autoFocus required maxLength={SUBJECT_MAX} value={subject} onChange={(event) => setSubject(event.target.value)} />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${fieldId}-text`}>Text</FieldLabel>
        <Textarea id={`${fieldId}-text`} required maxLength={TEXT_MAX} value={text} onChange={(event) => setText(event.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={isSaving || isReplaced || !subject.trim() || !text.trim()}>
          Save
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={isSaving} onClick={onDone}>
          {isReplaced ? "Show the new words" : "Cancel"}
        </Button>
        {isReplaced ? (
          <span role="alert" className="text-ui text-warning">
            Somebody else changed this email meanwhile, so yours cannot be saved.
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">Changes only this email. It still waits for your OK.</span>
        )}
      </div>
    </form>
  )
}
