import Link from "next/link"
import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import { MessageText } from "@/components/workflows/message-text"
import { Button } from "@/components/ui/button"
import { Tag, type TagTone } from "@/components/ui/tag"
import { messageTo } from "@/convex/workflows/model"
import { APPROVALS_HREF } from "@/lib/workflows/links"

type RunMessage = FunctionReturnType<typeof api.workflows.getRun>["messages"][number]

const STATUSES: Record<RunMessage["status"], { label: string; tone: TagTone }> = {
  asking: { label: "Waits for an OK", tone: "warning" },
  queued: { label: "Leaves soon", tone: "info" },
  sending: { label: "Being sent", tone: "info" },
  held: { label: "Waits until the workflow is on", tone: "neutral" },
  sent: { label: "Sent", tone: "success" },
  failed: { label: "Not sent", tone: "destructive" },
  skipped: { label: "Skipped", tone: "neutral" },
  dropped: { label: "Not needed any more", tone: "neutral" },
}

/** What the step a run is at still has to send, or could not. */
export function RunMessages({ messages }: { messages: readonly RunMessage[] }) {
  if (messages.length === 0) return null
  return (
    <section aria-label="Messages of this step" className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">{messages.length === 1 ? "The message of this step" : "The messages of this step"}</h3>
      <ul className="flex flex-col gap-4">
        {messages.map(({ _id, content, status, error }) => {
          const { label, tone } = STATUSES[status]
          return (
            <li key={_id} className="flex flex-col gap-1.5 text-ui">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 break-words">To {messageTo(content)}</span>
                <Tag tone={tone}>{label}</Tag>
              </div>
              {error ? <p className={status === "failed" ? "break-words text-destructive" : "break-words text-muted-foreground"}>{error}</p> : null}
              <MessageText subject={content.kind === "email" ? content.subject : null} text={content.text} />
            </li>
          )
        })}
      </ul>
      {messages.some(({ status }) => status === "asking") ? (
        <Button asChild size="sm" className="self-start">
          <Link href={APPROVALS_HREF}>Read it and decide</Link>
        </Button>
      ) : null}
    </section>
  )
}
