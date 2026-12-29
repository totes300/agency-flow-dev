"use client"

import { ZapIcon } from "lucide-react"
import { useEditorContext } from "@/components/workflows/editor-context"
import { FlowCard } from "@/components/workflows/flow/flow-card"
import { triggerKind } from "@/components/workflows/triggers/catalog"
import type { Trigger } from "@/convex/workflows/model"
import { conditionsWords } from "@/lib/workflows/conditions"

export function TriggerCard({ trigger, ...props }: { trigger: Trigger | null; problem: string | null; isSelected: boolean; isNew: boolean; onClick: () => void }) {
  const { names } = useEditorContext()
  if (!trigger) {
    return <FlowCard data-step="trigger" kind={{ icon: ZapIcon, tone: "info" }} title="Choose what starts it" text="Something happens, something is late, or a set time comes" {...props} problem={null} />
  }
  const kind = triggerKind(trigger.type)
  return (
    <FlowCard
      data-step="trigger"
      kind={kind}
      title="When"
      text={
        <>
          {kind.summary(trigger, names)}
          {trigger.scope.items.length > 0 ? <span className="mt-0.5 block">Only if {conditionsWords(trigger.scope, names)}</span> : null}
        </>
      }
      {...props}
    />
  )
}
