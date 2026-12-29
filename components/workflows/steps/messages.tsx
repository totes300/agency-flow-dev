"use client"

import { InboxIcon, MessageSquareIcon } from "lucide-react"
import { RecipientField } from "@/components/workflows/fields/recipient-field"
import { TextField } from "@/components/workflows/fields/text-field"
import type { StepFormProps, StepKind } from "@/components/workflows/kinds"
import { recipientWords } from "@/lib/workflows/words"

export const inbox: StepKind<"inbox"> = {
  label: "Send an Inbox message",
  hint: "Somebody on the team hears about it in the app",
  group: "Tell somebody",
  icon: InboxIcon,
  tone: "neutral",
  start: ({ people }) => ({ type: "inbox", to: { kind: people ? "assignees" : "owner" }, text: "" }),
  summary: ({ to, text }, names) => `To ${to ? recipientWords(to, names) : "…"}: ${text || "…"}`,
  phrase: ({ to }, names) => `notify ${to ? recipientWords(to, names) : "…"}`,
  Form: InboxForm,
}

function InboxForm({ step, onChange }: StepFormProps<"inbox">) {
  return (
    <>
      <RecipientField label="To" value={step.to} onChange={(to) => onChange({ ...step, to })} />
      <TextField label="Message" placeholder="What should they know?" isMultiline step={step} value={step.text} onChange={(text) => onChange({ ...step, text }, "text")} />
    </>
  )
}

export const comment: StepKind<"comment"> = {
  label: "Write a comment",
  hint: "On the task that started it",
  group: "Tell somebody",
  icon: MessageSquareIcon,
  tone: "neutral",
  start: () => ({ type: "comment", text: "" }),
  summary: ({ text }) => text || "…",
  phrase: () => "write a comment on the task",
  Form: CommentForm,
  needsTask: true,
}

function CommentForm({ step, onChange }: StepFormProps<"comment">) {
  return <TextField label="Comment" placeholder="Everybody who sees the task can read it" isMultiline step={step} value={step.text} onChange={(text) => onChange({ ...step, text }, "text")} />
}
