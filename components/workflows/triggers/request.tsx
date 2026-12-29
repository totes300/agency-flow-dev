"use client"

import { WebhookIcon } from "lucide-react"
import { RequestAddress } from "@/components/workflows/fields/request-address"
import type { TriggerKind } from "@/components/workflows/kinds"

export const request: TriggerKind<"request"> = {
  group: "Outside",
  tone: "info",
  label: "A request comes in",
  hint: "A form, a website or another app calls an address",
  icon: WebhookIcon,
  when: "Runs as soon as something calls its address",
  start: () => ({ type: "request", repeat: { mode: "every" } }),
  summary: () => "A request comes in",
  repeats: [],
  // Its address belongs to the workflow, not to the draft.
  Form: () => <RequestAddress />,
}
