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
import { isOverdue, type Approval } from "@/lib/workflows/approvals"
import { recordName, workflowHref } from "@/lib/workflows/links"

type Props = {
  approval: Approval
  now: number
  isBusy: boolean
  /** Null when there is only one, so nothing to choose from. */
  choice: { isChosen: boolean; onToggle: () => void } | null
  isEditing: boolean
  /** Somebody else decided about it while it was being changed. */
  isGone: boolean
  /** Where the reason is that keeps every email from being sent; without it the card says its own. */
  sharedBlockId: string | undefined
  /** Null while another one is being changed. */
  onEdit: (() => void) | null
  onEdited: () => void
  onSend: () => void
  onSkip: () => void
}

const LINK_CLASS = "rounded-xs text-foreground underline-offset-2 hover:underline focus-ring"

/** One email that waits: to whom, why, and all of its words. */
export function ApprovalCard({ approval, now, isBusy, choice, isEditing, isGone, sharedBlockId, onEdit, onEdited, onSend, onSkip }: Props) {
  const titleId = useId()
  const ownBlockId = useId()
  const blockedId = sharedBlockId ?? ownBlockId
  const { content, record, workflowId, workflowName, createdAt, blocked, warnings } = approval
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
            {record.path ? (
              <Link href={record.path} className={LINK_CLASS}>
                {recordName(record)}
              </Link>
            ) : (
              recordName(record)
            )}
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground" title={formatFullTimestamp(createdAt)}>
          {isOverdue(approval, now) ? <Tag tone="warning">Waits long</Tag> : null}
          {formatRelativeTime(createdAt, now)}
        </span>
      </header>
      {blocked && !sharedBlockId ? <Warning id={blockedId}>{blocked}</Warning> : null}
      {warnings.map((warning) => (
        <Warning key={warning}>{warning}</Warning>
      ))}
      {isEditing ? (
        <ApprovalForm approval={approval} isGone={isGone} onDone={onEdited} />
      ) : (
        <>
          <MessageText subject={content.subject} text={content.text} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={isBusy || blocked !== null} aria-describedby={blocked ? blockedId : undefined} onClick={onSend}>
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

export function Warning({ id, children }: { id?: string; children: string }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-ui text-warning">
      <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
      {children}
    </p>
  )
}
