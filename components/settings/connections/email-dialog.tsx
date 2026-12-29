"use client"

import { useId, useState } from "react"
import { useAction } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Connections } from "@/components/settings/connections/settings-connections"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { FormModal, FormModalBody, FormModalDescription, FormModalFooter, FormModalHeader, FormModalTitle } from "@/components/ui/form-modal"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { extractErrorMessage } from "@/lib/toast-helpers"

/** The Resend account emails leave from. The key is only written here, never shown again. Mounted while it is open. */
export function EmailDialog({ email, onClose }: { email: Connections["email"]; onClose: () => void }) {
  const id = useId()
  const saveEmail = useAction(api.connections.saveEmail)
  // One that stopped working is no use to keep.
  const keepsKey = email !== null && !email.problem
  const [key, setKey] = useState("")
  const [fromName, setFromName] = useState(email?.fromName ?? "")
  const [fromEmail, setFromEmail] = useState(email?.fromEmail ?? "")
  const [replyTo, setReplyTo] = useState(email?.replyTo ?? "")
  const [error, setError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const save = async () => {
    setIsSaving(true)
    setError(null)
    try {
      const result = await saveEmail({ key: key.trim() || undefined, fromName, fromEmail, replyTo: replyTo.trim() || undefined })
      if (result.ok) {
        toast.success("Email is connected")
        onClose()
        return
      }
      setError(result.error)
    } catch (failure) {
      setError(extractErrorMessage(failure, "Could not save it. Try again."))
    }
    setIsSaving(false)
  }

  return (
    <FormModal open onOpenChange={(open) => !open && !isSaving && onClose()} size="md">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <FormModalHeader>
          <FormModalTitle>{keepsKey ? "Edit email" : email ? "Connect email again" : "Connect email"}</FormModalTitle>
          <FormModalDescription>
            Emails leave through your own Resend account. Make a key at{" "}
            <a href="https://resend.com/api-keys" target="_blank" rel="noreferrer noopener" className="font-medium text-foreground underline-offset-2 hover:underline">
              resend.com/api-keys
            </a>
            . It is stored encrypted.
          </FormModalDescription>
        </FormModalHeader>
        <FormModalBody>
          <Field>
            <FieldLabel htmlFor={`${id}-key`}>Resend API key</FieldLabel>
            <Input id={`${id}-key`} type="password" autoComplete="off" placeholder={email?.keyMask || "re_…"} required={!keepsKey} value={key} onChange={(event) => setKey(event.target.value)} />
            {email ? <FieldDescription>{keepsKey ? "Leave it empty to keep the key you have." : "The one you had does not work any more. Paste a new one."}</FieldDescription> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>Sender name</FieldLabel>
            <Input id={`${id}-name`} required maxLength={100} placeholder="Your agency" value={fromName} onChange={(event) => setFromName(event.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-from`}>Sender address</FieldLabel>
            <Input id={`${id}-from`} type="email" required placeholder="hello@example.com" value={fromEmail} onChange={(event) => setFromEmail(event.target.value)} />
            <FieldDescription>Its domain has to be verified in Resend.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-reply`}>Reply address (optional)</FieldLabel>
            <Input id={`${id}-reply`} type="email" value={replyTo} onChange={(event) => setReplyTo(event.target.value)} />
            <FieldDescription>Without one, answers go to the owner of the workflow.</FieldDescription>
          </Field>
          {error ? <FieldError>{error}</FieldError> : null}
        </FormModalBody>
        <FormModalFooter>
          <Button variant="outline" type="button" disabled={isSaving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSaving}>
            {isSaving ? <Spinner /> : null}
            {keepsKey ? "Save" : "Connect"}
          </Button>
        </FormModalFooter>
      </form>
    </FormModal>
  )
}
