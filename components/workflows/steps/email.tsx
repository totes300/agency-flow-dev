"use client"

import { MailIcon } from "lucide-react"
import { useEditorContext } from "@/components/workflows/editor-context"
import { ConnectionNotice } from "@/components/workflows/fields/connection-notice"
import { RecipientField } from "@/components/workflows/fields/recipient-field"
import { SwitchField } from "@/components/workflows/fields/switch-field"
import { TextField } from "@/components/workflows/fields/text-field"
import type { StepFormProps, StepKind } from "@/components/workflows/kinds"
import { isClientRecipient, SUBJECTS, type EmailRecipient } from "@/convex/workflows/model"
import { recipientWords } from "@/lib/workflows/words"

type ClientRecipient = Extract<EmailRecipient, { kind: "clientContact" | "clientBilling" }>
const CLIENT: { label: string; options: readonly { to: ClientRecipient; label: string }[] } = {
  label: "The client",
  options: [
    { to: { kind: "clientContact" }, label: "The client’s main contact" },
    { to: { kind: "clientBilling" }, label: "The client’s billing address" },
  ],
}

export const email: StepKind<"email"> = {
  label: "Send an email",
  hint: "To the client or somebody on the team",
  group: "Tell somebody",
  icon: MailIcon,
  tone: "neutral",
  start: ({ hasClient, people }) => ({ type: "email", to: { kind: hasClient ? "clientContact" : people ? "assignees" : "owner" }, subject: "", text: "", ask: true }),
  summary: ({ to, subject }, names) => `To ${to ? recipientWords(to, names) : "…"}: ${subject || "…"}`,
  phrase: ({ to, ask }, names) => `email ${to ? recipientWords(to, names) : "…"}${to && isClientRecipient(to) ? (ask ? " after an OK" : " without an OK") : ""}`,
  Form: EmailForm,
}

function EmailForm({ step, onChange }: StepFormProps<"email">) {
  const { names } = useEditorContext()
  const toClient = step.to !== null && isClientRecipient(step.to)
  return (
    <>
      <ConnectionNotice kind="email" />
      <RecipientField label="To" others={SUBJECTS[names.kind].hasClient ? CLIENT : undefined} value={step.to} onChange={(to) => onChange({ ...step, to })} />
      <TextField label="Subject" placeholder="What is it about?" step={step} value={step.subject} onChange={(subject) => onChange({ ...step, subject }, "subject")} />
      <TextField
        label="Text"
        placeholder={toClient ? "What should the client know?" : "What should they know?"}
        description={toClient ? "When a field is empty, nothing is sent and the run stops. Click a field to write the words for that case." : undefined}
        isMultiline
        step={step}
        value={step.text}
        onChange={(text) => onChange({ ...step, text }, "text")}
      />
      {toClient ? (
        <SwitchField
          label="Wait for an OK before it is sent"
          description={step.ask ? "An admin reads it first on the Workflows page, under Waiting for OK." : "Off: it goes to the client by itself, and nobody reads it first."}
          checked={step.ask}
          onChange={(ask) => onChange({ ...step, ask })}
        />
      ) : null}
    </>
  )
}
