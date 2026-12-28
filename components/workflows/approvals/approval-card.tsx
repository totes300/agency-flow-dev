"use client"

import { useId } from "react"
import Link from "next/link"
import { TriangleAlertIcon } from "lucide-react"
import { ApprovalForm } from "@/components/workflows/approvals/approval-form"
import { MessageText } from "@/components/workflows/message-text"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Tag } from "@/components/ui/tag"
import { messageTo } from "@/convex/workflows/model"
import { formatFullTimestamp, formatRelativeTime } from "@/lib/format"
import { taskPagePath } from "@/lib/task-detail"
import { isOverdue, type Approval } from "@/lib/workflows/approvals"
import { workflowHref } from "@/lib/workflows/links"

type Props = {
  approval: Approval
  now: number
  isBusy: boolean
  /** Null when there is only one, so nothing to choose from. */
  choice: { isChosen: boolean; onToggle: () => void } | null
  isEditing: boolean
  /** Null while another one is being changed. */
  onEdit: (() => void) | null
  onEdited: () => void
  onSend: () => void
  onSkip: () => void
}

const LINK_CLASS = "rounded-xs text-foreground underline-offset-2 hover:underline focus-ring"

/** One email that waits: to whom, why, and all of its words. */
export function ApprovalCard({ approval, now, isBusy, choice, isEditing, onEdit, onEdited, onSend, onSkip }: Props) {
  const titleId = useId()
  const { content, record, workflowId, workflowName, createdAt, isStale, isOff } = approval
  const to = messageTo(content)
  return (
    <article aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <header className="flex items-start gap-3">
        {choice ? <Checkbox className="mt-0.5" aria-label={`Choose the email to ${to}`} checked={choice.isChosen} disabled={isEditing} onCheckedChange={choice.onToggle} /> : null}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id={titleId} className="text-sm font-medium break-words">
            To {to}
          </h2>
          <p className="text-xs break-words text-muted-foreground">
            From{" "}
            <Link href={workflowHref(workflowId)} className={LINK_CLASS}>
              {workflowName}
            </Link>{" "}
            about{" "}
            <Link href={taskPagePath(record.key)} className={LINK_CLASS}>
              {record.key} {record.title}
            </Link>
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground" title={formatFullTimestamp(createdAt)}>
          {isOverdue(approval, now) ? <Tag tone="warning">Waits long</Tag> : null}
          {formatRelativeTime(createdAt, now)}
        </span>
      </header>
      {isStale ? <Warning>The task has changed since this was written.</Warning> : null}
      {isOff ? <Warning>The workflow is off, so this cannot be sent. Turn it on first, or skip the email.</Warning> : null}
      {isEditing ? (
        <ApprovalForm approval={approval} onDone={onEdited} />
      ) : (
        <>
          <MessageText subject={content.subject} text={content.text} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={isBusy || isOff} onClick={onSend}>
              Send
            </Button>
            <Button variant="outline" size="sm" disabled={isBusy || !onEdit} onClick={onEdit ?? undefined}>
              Edit
            </Button>
            <Button variant="quiet" size="sm" disabled={isBusy} onClick={onSkip}>
              Skip
            </Button>
          </div>
        </>
      )}
    </article>
  )
}

function Warning({ children }: { children: string }) {
  return (
    <p className="flex items-start gap-1.5 text-ui text-warning">
      <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
      {children}
    </p>
  )
}
