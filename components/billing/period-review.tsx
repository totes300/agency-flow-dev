"use client"

import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { toast } from "sonner"
import { PlusIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { CloseWorkspaceData, CloseWorkspaceRow } from "@/convex/billingViews"
import type { PeriodRow } from "@/convex/lib/billing/projectPeriods"
import { billingTypeLabel, monthLabel } from "@/convex/lib/billing/labels"
import { toMinor } from "@/convex/lib/billing/money"
import { summarizeCloseFlags } from "@/convex/lib/closeFlags"
import { addDaysToDateString } from "@/convex/lib/todayPlan"
import { BillingEmptyPage } from "@/components/billing/empty-page"
import { UsedTime, listDate } from "@/components/billing/billing-table"
import {
  PeriodMenu,
  closeWorkspaceHref,
  invoiceHref,
  monthlyReportHref,
  usePeriodActions,
  useWorksheetExport,
  type ActionTarget,
} from "@/components/billing/period-actions"
import { EmptyState } from "@/components/empty-state"
import { PeriodStateChip } from "@/components/billing/period-state-chip"
import {
  FileLink,
  Line,
  Lines,
  RailHint,
  RailLayout,
  RailSection,
  RailSections,
  RailTotal,
  WorksheetFile,
} from "@/components/billing/rail"
import { TimeEntryModal } from "@/components/projects/time-entry-modal"
import { TaskDetailDrawer } from "@/components/task-detail/task-detail-drawer"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatHoursShort, formatMinor, formatShortDate } from "@/lib/format"
import { useTaskDetailNav } from "@/lib/hooks/use-task-detail-nav"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"

const BACK = "/billing"

/**
 * The review of one project period: its time on the left, what it comes to and
 * the one decision on the right. Every number is priced by the server; moving
 * or editing an entry updates the total by itself. A closed period shows the
 * same page read-only.
 */
export function PeriodReview({ data }: { data: CloseWorkspaceData }) {
  if (!data.periodRow) {
    return (
      <BillingEmptyPage
        art="clock"
        title="Nothing to review"
        description={`${data.project.name} has no billable time in ${data.period.label}.`}
        action={
          <Button variant="outline" asChild>
            <Link href={BACK}>Back to Billing</Link>
          </Button>
        }
      />
    )
  }
  return <Review data={data} row={data.periodRow} />
}

function Review({ data, row }: { data: CloseWorkspaceData; row: PeriodRow }) {
  const actions = usePeriodActions()
  const exportWorksheet = useWorksheetExport()
  const { project, client, currency, today } = data
  const target: ActionTarget = {
    projectId: project.id,
    projectName: project.name,
    currency,
    period: row,
    invoice: row.invoice,
  }
  const { button, hint } = useDecision(data, row, () => actions.open("set_rate", target))
  const ladder = data.monthlyBalances
  const type = billingTypeLabel({
    billingType: project.billingType,
    rolloverEnabled: project.rolloverEnabled,
    cycleLength: project.cycleLength ?? undefined,
  })

  return (
    <>
      <RailLayout
        action={button}
        header={
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="text-lg leading-7 font-semibold">{row.label}</h1>
              {row.state === "in_progress" ? null : <PeriodStateChip state={row.state} />}
              <span className="ml-auto">
                <PeriodMenu label={`${row.label} actions`} undoItems={row.undo} onUndo={(item) => actions.undo(target, item)} />
              </span>
            </div>
            <p className="text-ui text-muted-foreground">
              <Link href={`/projects/${project.id}?tab=billing`} className="text-foreground underline-offset-4 hover:underline">
                {project.name}
              </Link>
              {` · ${client.name} · ${type}`}
            </p>
          </>
        }
        rail={
          <>
            <RailTotal label="Invoice total">{row.missingRate ? "—" : formatMinor(row.amountMinor, currency)}</RailTotal>
            <Calculation data={data} row={row} />
            {button ? <div className="mt-4 max-lg:hidden">{button}</div> : null}
            {hint ? <RailHint>{hint}</RailHint> : null}
            <RailSections>
              {ladder.length > 1 ? (
                <RailSection title={`Rollover, ${formatHoursShort(ladder[0].includedMinutes)} included per month`}>
                  <RolloverTable rows={ladder} />
                </RailSection>
              ) : null}
              {data.later.length > 0 && !data.isClosed ? (
                <RailSection title="Next in this project">
                  <Lines>
                    {data.later.map((p) => (
                      <Line key={p.key} label={p.label}>
                        {p.missingRate ? "No rate" : formatMinor(p.amountMinor, currency)}
                      </Line>
                    ))}
                  </Lines>
                </RailSection>
              ) : null}
              <RailSection title="Files">
                {row.documents.monthlyReport ? (
                  <FileLink href={monthlyReportHref(project.id, row, today)} label="Period report" kind="PDF" />
                ) : null}
                <WorksheetFile run={() => exportWorksheet(project.id, row)} />
              </RailSection>
            </RailSections>
          </>
        }
      >
        <Entries data={data} />
      </RailLayout>
      {actions.dialogs}
    </>
  )
}

// ─── The decision ────────────────────────────────────────────────────────────

/** The page's one button and the sentence under it. */
function useDecision(data: CloseWorkspaceData, row: PeriodRow, onSetRate: () => void): { button: ReactNode; hint: ReactNode } {
  const router = useRouter()
  const commitClose = useMutation(api.billingCloses.commitClose)
  const [pending, setPending] = useState(false)
  const { project, today } = data
  const next = data.later[0]

  async function commit() {
    setPending(true)
    try {
      // The server derives scope and price again; it drafts an invoice only when there is money to bill.
      const { invoiceId } = await commitClose({ projectId: project.id, periodStart: data.period.start })
      const nextHref = next ? closeWorkspaceHref(project.id, next.key) : null
      if (invoiceId) {
        router.push(invoiceHref(invoiceId, BACK))
        toast.success(
          `${row.label} draft created`,
          nextHref ? { action: { label: `Review ${next.label}`, onClick: () => router.push(nextHref) } } : undefined,
        )
      } else {
        router.push(nextHref ?? BACK)
        toast.success(`${row.label} closed`)
      }
    } catch (err) {
      toastError(err, "Couldn't close the period")
      setPending(false)
    }
  }

  const link = (href: string, label: string) => (
    <Button className="w-full" asChild>
      <Link href={href}>{label}</Link>
    </Button>
  )

  if (row.invoice) {
    const draft = row.invoice.status === "draft"
    return {
      button: link(invoiceHref(row.invoice.id, closeWorkspaceHref(project.id, row.key)), draft ? "Open draft" : "Open invoice"),
      hint: draft ? "This time is locked while the draft exists. Delete the draft to change it." : "This time is locked by the invoice.",
    }
  }
  if (row.closeId) return { button: null, hint: "This period is closed. Reopen it to change its time." }
  if (row.state === "in_progress") {
    return { button: null, hint: `Can be reviewed from ${listDate(addDaysToDateString(row.end, 1), today)}.` }
  }
  if (row.blockedBy) {
    return {
      button: link(closeWorkspaceHref(project.id, row.blockedBy.key), `Review ${row.blockedBy.label}`),
      hint: `Periods close oldest first. This one waits for ${row.blockedBy.label}.`,
    }
  }
  if (row.missingRate) {
    return {
      button: (
        <Button className="w-full" onClick={onSetRate}>
          Set rate
        </Button>
      ),
      hint: `${formatHoursShort(row.overageMinutes)} cannot be priced yet.${data.later.length > 0 ? " Later periods wait until this one is settled." : ""}`,
    }
  }
  const bills = row.amountMinor > 0
  return {
    button: (
      <Button className="w-full" disabled={pending} onClick={() => void commit()}>
        {pending ? <Spinner data-icon="inline-start" /> : null}
        {bills ? "Create draft invoice" : "Close without invoice"}
      </Button>
    ),
    hint: bills
      ? "Time locks when the draft is created. Nothing is sent to the client."
      : row.autoClosesOn && row.autoClosesOn > today
        ? `Closes automatically on ${listDate(row.autoClosesOn, today)} if you leave it.`
        : null,
  }
}

/** How the total comes together, read top to bottom. */
function Calculation({ data, row }: { data: CloseWorkspaceData; row: PeriodRow }) {
  const { currency } = data
  const perHour = (rateMinor: number) => `× ${formatMinor(rateMinor, currency)} / h`
  if (row.includedMinutes !== null) {
    const over = row.overageMinutes
    const rate = data.overageRate !== null ? formatMinor(toMinor(data.overageRate, currency), currency) : null
    return (
      <Lines className="mt-3">
        <Line label="Used">{formatHoursShort(row.usageMinutes)}</Line>
        <Line label="Retainer">−{formatHoursShort(row.includedMinutes)}</Line>
        <Line label={over > 0 ? "Overage" : "Left"} total>
          {formatHoursShort(over > 0 ? over : row.includedMinutes - row.usageMinutes)}
        </Line>
        {over > 0 && rate && !row.missingRate ? <Line label="Rate">{`× ${rate} / h`}</Line> : null}
      </Lines>
    )
  }
  const billed = data.rateLines.reduce((sum, l) => sum + l.billedMinutes, 0)
  return (
    <Lines className="mt-3">
      <Line label="Used">{formatHoursShort(row.usageMinutes)}</Line>
      {billed !== row.usageMinutes && billed > 0 ? <Line label="Billed, after rounding">{formatHoursShort(billed)}</Line> : null}
      {data.rateLines.length === 1 ? (
        <Line label="Rate">{perHour(data.rateLines[0].rateMinor)}</Line>
      ) : (
        data.rateLines.map((l) => (
          <Line key={l.rateMinor} label={`${formatHoursShort(l.billedMinutes)} ${perHour(l.rateMinor)}`}>
            {formatMinor(l.amountMinor, currency)}
          </Line>
        ))
      )}
    </Lines>
  )
}

/** Month by month: time used and the balance it leaves for the next month. */
function RolloverTable({ rows }: { rows: CloseWorkspaceData["monthlyBalances"] }) {
  return (
    <Table className="text-ui [&_td]:px-0 [&_td]:py-1 [&_th]:h-7 [&_th]:px-0 [&_th]:text-xs">
      <TableHeader>
        <TableRow className="border-border-subtle hover:bg-transparent">
          <TableHead>Month</TableHead>
          <TableHead className="text-right">Used</TableHead>
          <TableHead className="text-right">Balance</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((m) => (
          <TableRow key={m.monthKey} className="border-0 hover:bg-transparent">
            <TableCell>{monthLabel(m.monthKey)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatHoursShort(m.usedMinutes)}</TableCell>
            <TableCell className={cn("text-right tabular-nums", m.balanceMinutes < 0 && !m.pending && "text-destructive")}>
              {m.pending ? "—" : `${m.balanceMinutes > 0 ? "+" : m.balanceMinutes < 0 ? "−" : ""}${formatHoursShort(Math.abs(m.balanceMinutes))}`}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

// ─── Time ────────────────────────────────────────────────────────────────────

type Editing = { mode: "create" } | { mode: "edit"; entry: CloseWorkspaceRow }

function groupBy<K>(rows: CloseWorkspaceRow[], keyOf: (row: CloseWorkspaceRow) => K): Map<K, CloseWorkspaceRow[]> {
  const groups = new Map<K, CloseWorkspaceRow[]>()
  for (const row of rows) {
    const key = keyOf(row)
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return groups
}

function Entries({ data }: { data: CloseWorkspaceData }) {
  const { isAuthenticated } = useConvexAuth()
  const editable = !data.isClosed
  const openTask = useTaskDetailNav()
  const [editing, setEditing] = useState<Editing | null>(null)
  const skipEntries = useMutation(api.billingCloses.skipEntries)
  const load = isAuthenticated && editing !== null
  const categories = useQuery(api.workCategories.list, load ? { includeArchived: true } : "skip")
  const orgMembers = useQuery(api.orgMembers.listOrgMembers, load ? {} : "skip")
  // Before the dialog opens: it takes the person as it is mounted.
  const currentUser = useQuery(api.users.current, isAuthenticated ? {} : "skip")

  const rows = data.entries.filter((e) => !e.skipped)
  const moved = data.entries.filter((e) => e.skipped)
  const people = [...new Set(data.entries.map((e) => e.userName))]
  const taskIds = [...new Set(data.entries.map((e) => e.taskId.toString()))]

  async function move(entryId: Id<"timeEntries">, clear: boolean) {
    setEditing(null)
    try {
      await skipEntries({ entryIds: [entryId], clear })
      if (!clear) {
        toast(`Moved to ${data.nextPeriodLabel}`, {
          action: { label: "Undo", onClick: () => void move(entryId, true) },
        })
      }
    } catch (err) {
      toastError(err, clear ? "Couldn't bring it back" : "Couldn't move the entry")
    }
  }

  const facts = [
    `${rows.length} ${rows.length === 1 ? "entry" : "entries"}${people.length === 1 ? ` by ${people[0]}` : ""}`,
    ...summarizeCloseFlags(data.flags).flatMap(({ kind, count }) => {
      if (kind === "missing-note") return `${count} without a note`
      if (kind === "long-entry") return `${count} over 8h`
      if (kind === "running-timer") return count === 1 ? "a timer is still running" : `${count} timers are still running`
      return []
    }),
  ]
  const entry = editing?.mode === "edit" ? editing.entry : null
  const shared = { showPerson: people.length > 1, editable, nextLabel: data.nextPeriodLabel, onMove: move }
  const edit = (e: CloseWorkspaceRow) => setEditing({ mode: "edit", entry: e })

  return (
    <div className="@container px-4 pt-3 pb-12 md:px-6">
      <div className="flex min-h-8 items-center justify-between gap-3 text-ui">
        <p className="text-muted-foreground">{facts.join(", ")}</p>
        {editable ? (
          <Button variant="outline" size="sm" onClick={() => setEditing({ mode: "create" })}>
            <PlusIcon data-icon="inline-start" />
            Add time
          </Button>
        ) : null}
      </div>
      <div className="mt-3 flex flex-col gap-4">
        {[...groupBy(moved, (e) => e.skippedToLabel)].map(([label, list]) => (
          <EntryTable key={`moved-${label}`} title={`Moved to ${label}`} rows={list} moved {...shared} onEdit={edit} />
        ))}
        {[...groupBy(rows, (e) => e.taskId)].map(([taskId, list]) => (
          <EntryTable
            key={taskId}
            title={list[0].taskTitle}
            onOpenTitle={() => openTask(taskId)}
            rows={list}
            {...shared}
            onEdit={edit}
          />
        ))}
        {rows.length === 0 ? (
          <EmptyState art="clock" size="sm" title="No time in this period" />
        ) : null}
      </div>

      {taskIds.length > 0 ? <TaskDetailDrawer taskIds={taskIds} isAdmin /> : null}
      {editing ? (
        <TimeEntryModal
          open
          onOpenChange={(open) => !open && setEditing(null)}
          projectId={data.project.id}
          projectTeamMembers={data.project.teamMembers}
          isAdmin // the review is admin-only
          currentUserId={currentUser?._id}
          orgMembers={orgMembers}
          categories={categories}
          footerAction={
            entry && editable && (entry.skipped || data.nextPeriodLabel)
              ? (unsaved) => (
                  // It moves the entry as it is saved, so changes must not get lost on the way.
                  <span title={unsaved ? "Save your changes first" : undefined}>
                    <Button type="button" variant="ghost" disabled={unsaved} onClick={() => void move(entry._id, entry.skipped)}>
                      {entry.skipped ? "Bring back" : `Move to ${data.nextPeriodLabel}`}
                    </Button>
                  </span>
                )
              : undefined
          }
          {...(entry
            ? {
                mode: "edit" as const,
                entry: {
                  _id: entry._id,
                  taskId: entry.taskId,
                  date: entry.date,
                  startedAt: entry.startedAt,
                  durationMinutes: entry.durationMinutes,
                  isBillable: entry.isBillable,
                  note: entry.note,
                  closed: entry.closeStatus !== undefined,
                  invoiceId: entry.invoiceId,
                  userId: entry.userId,
                  snapshotCategoryId: entry.workCategoryId,
                },
              }
            : { mode: "create" as const })}
        />
      ) : null}
    </div>
  )
}

/** One task's entries (or the ones moved out of the period), with the billable time they add up to. */
function EntryTable({
  title,
  onOpenTitle,
  rows,
  moved = false,
  showPerson,
  editable,
  nextLabel,
  onMove,
  onEdit,
}: {
  title: string
  onOpenTitle?: () => void
  rows: CloseWorkspaceRow[]
  moved?: boolean
  showPerson: boolean
  editable: boolean
  nextLabel: string | null
  onMove: (entryId: Id<"timeEntries">, clear: boolean) => void
  onEdit: (row: CloseWorkspaceRow) => void
}) {
  const billable = rows.reduce((sum, e) => sum + (e.isBillable ? e.durationMinutes : 0), 0)
  const canMove = editable && (moved || nextLabel !== null)
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <Table className={cn("text-ui [&_td]:px-3 [&_td]:py-2 [&_tr]:border-border-subtle", moved && "text-muted-foreground")}>
        <TableBody>
          <TableRow className="bg-muted hover:bg-muted">
            <TableCell colSpan={2} className="max-w-0 truncate font-medium text-foreground">
              {onOpenTitle ? (
                <button type="button" className="underline-offset-4 hover:underline focus-ring" onClick={onOpenTitle}>
                  {title}
                </button>
              ) : (
                title
              )}
              <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{rows.length}</span>
            </TableCell>
            <TableCell className="text-right font-medium text-foreground tabular-nums">
              <UsedTime used={billable} included={null} />
            </TableCell>
          </TableRow>
          {rows.map((e) => (
            <TableRow
              key={e._id}
              className="group cursor-pointer"
              onClick={(ev) => {
                if (!(ev.target as HTMLElement).closest("button")) onEdit(e)
              }}
            >
              <TableCell className="w-20 min-w-20 align-top text-muted-foreground tabular-nums">{formatShortDate(e.date)}</TableCell>
              <TableCell className="w-full max-w-0 align-top whitespace-normal">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <button type="button" className="line-clamp-2 w-full text-left break-words focus-ring" onClick={() => onEdit(e)}>
                      {e.note ?? <span className="text-muted-foreground">No note</span>}
                    </button>
                    <EntryFacts entry={e} moved={moved} showPerson={showPerson} />
                  </div>
                  {/* On a narrow screen a row has no room for it: the entry's dialog moves it. */}
                  {canMove ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className={cn(
                        "-my-1 text-muted-foreground",
                        !moved &&
                          "reveal group-hover:opacity-100 @max-xl:hidden",
                      )}
                      onClick={() => onMove(e._id, moved)}
                    >
                      {moved ? "Bring back" : `Move to ${nextLabel}`}
                    </Button>
                  ) : null}
                </div>
              </TableCell>
              <TableCell className={cn("w-24 min-w-20 text-right align-top tabular-nums", !e.isBillable && "text-muted-foreground")}>
                {formatHoursShort(e.durationMinutes)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

/** What the date and note do not say: who, that it is late, that it is not billed. */
function EntryFacts({ entry, moved, showPerson }: { entry: CloseWorkspaceRow; moved: boolean; showPerson: boolean }) {
  const facts = [
    showPerson && entry.userName,
    !moved && entry.carried && `from ${entry.originMonthLabel}`,
    !entry.isBillable && "Non-billable",
  ].filter(Boolean)
  return facts.length > 0 ? <p className="text-xs text-muted-foreground">{facts.join(" · ")}</p> : null
}

export function PeriodReviewSkeleton() {
  return (
    <div data-full-bleed aria-busy="true" aria-label="Loading the period" className="flex flex-1 border-t border-border-subtle">
      <div className="flex flex-1 flex-col gap-3 px-4 pt-5 md:px-6">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mb-3 h-4 w-72 max-w-full" />
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
      <div className="hidden w-80 flex-col gap-3 border-l border-border-subtle px-5 pt-5 lg:flex">
        <Skeleton className="h-10 w-36" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    </div>
  )
}
