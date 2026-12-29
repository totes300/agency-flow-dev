"use client"

import { useState } from "react"
import { HashIcon } from "lucide-react"
import { ChannelField } from "@/components/workflows/fields/channel-field"
import { ConnectionNotice } from "@/components/workflows/fields/connection-notice"
import { RecipientField } from "@/components/workflows/fields/recipient-field"
import { TextField } from "@/components/workflows/fields/text-field"
import type { StepFormProps, StepKind, StepOf } from "@/components/workflows/kinds"
import { Segmented, SegmentedItem } from "@/components/ui/segmented"
import type { Names } from "@/lib/workflows/names"
import { recipientWords } from "@/lib/workflows/words"

const toWords = (to: StepOf<"slack">["to"], names: Names): string => (to === null ? "…" : to.kind === "channel" ? `#${to.name}${to.isShared ? " (shared with another company)" : ""}` : recipientWords(to, names))

export const slack: StepKind<"slack"> = {
  label: "Write on Slack",
  hint: "In a channel, or to one person",
  group: "Tell somebody",
  icon: HashIcon,
  tone: "neutral",
  start: () => ({ type: "slack", to: null, text: "" }),
  summary: ({ to, text }, names) => `To ${toWords(to, names)}: ${text || "…"}`,
  phrase: ({ to }, names) => `write to ${toWords(to, names)} on Slack`,
  Form: SlackForm,
}

type Place = "channel" | "person"

function SlackForm({ step, onChange }: StepFormProps<"slack">) {
  const { to } = step
  // What is chosen says which; this one counts until something is.
  const [wanted, setWanted] = useState<Place>("channel")
  const place: Place = to === null ? wanted : to.kind === "channel" ? "channel" : "person"
  const switchTo = (next: Place) => {
    setWanted(next)
    onChange({ ...step, to: null })
  }
  return (
    <>
      <ConnectionNotice kind="slack" />
      <Segmented aria-label="Channel or person" value={place} onValueChange={switchTo}>
        <SegmentedItem value="channel">Channel</SegmentedItem>
        <SegmentedItem value="person">Person</SegmentedItem>
      </Segmented>
      {place === "channel" ? (
        <ChannelField value={to?.kind === "channel" ? to : null} onChange={(channel) => onChange({ ...step, to: channel })} />
      ) : (
        <RecipientField label="To" value={to?.kind === "channel" ? null : to} onChange={(person) => onChange({ ...step, to: person })} />
      )}
      <TextField label="Message" placeholder="What should they know?" isMultiline step={step} value={step.text} onChange={(text) => onChange({ ...step, text }, "text")} />
    </>
  )
}
