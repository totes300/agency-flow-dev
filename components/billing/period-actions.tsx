"use client"

import { useCallback, useState } from "react"
import Link from "next/link"
import { useAction, useMutation } from "convex/react"
import { toast } from "sonner"
import { MoreHorizontalIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { PeriodInvoice, PeriodRow } from "@/convex/lib/billing/projectPeriods"
import type { PrimaryAction, UndoAction } from "@/convex/lib/billing/periodState"
import { MarkPaidDialog, SetRateDialog } from "@/components/billing/billing-dialogs"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { WorksheetMenuItem } from "@/components/worksheet/worksheet-menu-item"
import { formatMinor } from "@/lib/format"
import { toastError } from "@/lib/toast-helpers"

/**
 * What a person can do with a billing period or an invoice — one
 * implementation for the hub, the project page, the review and the invoice.
 * Which action a row offers comes from the server (`periodState.ts`); this
 * file maps each kind to its route, dialog or mutation.
 */

export function closeWorkspaceHref(projectId: Id<"projects">, periodKey: string): string {
  return `/billing/close/${projectId}/${periodKey}`
}

/** `from` is the path the invoice page's Back returns to. */
export function invoiceHref(invoiceId: Id<"invoices">, from: string): string {
  return `/invoices/${invoiceId}?from=${encodeURIComponent(from)}`
}

/** A monthly report path; a cycle reports on its latest started month. */
export function monthlyReportHref(projectId: Id<"projects">, row: Pick<PeriodRow, "end">, todayStr: string): string {
  const month = (row.end < todayStr ? row.end : todayStr).slice(0, 7)
  return `/projects/${projectId}/reports/${month}`
}

/** The thing an action works on. */
export type ActionTarget = {
  projectId: Id<"projects">
  projectName: string
  currency: string
  /** Null for an invoice without a period (fixed fee), or when the list does not know it. */
  period: { key: string; start?: string; label: string } | null
  invoice: Pick<PeriodInvoice, "id" | "number" | "totalMinor"> | null
}

type Dialog = { kind: "mark_paid" | "set_rate" | "delete_draft" | "void_invoice"; target: ActionTarget }

/** Dialogs and mutations behind the actions. Render `dialogs` once per view. */
export function usePeriodActions() {
  const changeStatus = useMutation(api.invoices.changeInvoiceStatus)
  const deleteInvoice = useMutation(api.invoices.deleteInvoice)
  const reopenClose = useMutation(api.billingCloses.reopenClose)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const close = useCallback(() => setDialog(null), [])

  async function run(fn: () => Promise<unknown>, success: string, failure: string): Promise<boolean> {
    try {
      await fn()
      toast.success(success)
      return true
    } catch (err) {
      toastError(err, failure)
      return false
    }
  }

  function undo(target: ActionTarget, item: UndoAction) {
    if (item.disabledReason) return
    const { invoice, period } = target
    const name = invoice?.number ?? "Invoice"
    switch (item.kind) {
      case "reopen_period": {
        const start = period?.start
        if (!start) return
        return void run(
          () => reopenClose({ projectId: target.projectId, periodStart: start }),
          `${period.label} reopened`,
          "Couldn't reopen the period",
        )
      }
      case "delete_draft":
      case "void_invoice":
        return setDialog({ kind: item.kind, target })
      case "revert_to_draft":
        if (!invoice) return
        return void run(
          () => changeStatus({ id: invoice.id, newStatus: "draft" }),
          `${name} is a draft again`,
          "Couldn't revert to draft",
        )
      case "mark_unpaid":
        if (!invoice) return
        return void run(
          () => changeStatus({ id: invoice.id, newStatus: "invoiced" }),
          `${name} marked as unpaid`,
          "Couldn't mark as unpaid",
        )
    }
  }

  async function release(target: ActionTarget, kind: "delete_draft" | "void_invoice") {
    const { invoice } = target
    close()
    if (!invoice) return
    if (kind === "delete_draft") {
      await run(() => deleteInvoice({ id: invoice.id }), "Draft deleted", "Couldn't delete the draft")
    } else {
      await run(
        () => changeStatus({ id: invoice.id, newStatus: "void" }),
        `${invoice.number ?? "Invoice"} voided`,
        "Couldn't void the invoice",
      )
    }
  }

  const target = dialog?.target
  const again = target?.period ? `${target.period.label} opens again and its time can be billed again.` : "Its amount can be invoiced again."
  const dialogs = (
    <>
      {dialog?.kind === "mark_paid" && target?.invoice ? (
        <MarkPaidDialog
          invoiceId={target.invoice.id}
          name={target.invoice.number ?? "invoice"}
          amount={formatMinor(target.invoice.totalMinor, target.currency)}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "set_rate" && target ? (
        <SetRateDialog projectId={target.projectId} projectName={target.projectName} currency={target.currency} onClose={close} />
      ) : null}
      <ConfirmDialog
        open={dialog?.kind === "delete_draft"}
        onOpenChange={(open) => !open && close()}
        title="Delete this draft?"
        description={`The draft is removed. ${again}`}
        confirmLabel="Delete draft"
        variant="destructive"
        onConfirm={() => target && void release(target, "delete_draft")}
      />
      <ConfirmDialog
        open={dialog?.kind === "void_invoice"}
        onOpenChange={(open) => !open && close()}
        title={`Void ${target?.invoice?.number ?? "this invoice"}?`}
        description={`The number stays used and the invoice is marked void. This can't be undone. ${again}`}
        confirmLabel="Void invoice"
        variant="destructive"
        onConfirm={() => target && void release(target, "void_invoice")}
      />
    </>
  )

  return { open: (kind: "mark_paid" | "set_rate", t: ActionTarget) => setDialog({ kind, target: t }), undo, dialogs }
}

export type PeriodActions = ReturnType<typeof usePeriodActions>

/** The one button a row or panel offers: a link when it opens a page, a button when it opens a dialog. */
export function ActionButton({
  action,
  target,
  actions,
  from,
  variant = "outline",
  size = "sm",
  className,
}: {
  action: PrimaryAction
  target: ActionTarget
  actions: PeriodActions
  from: string
  variant?: "default" | "outline"
  size?: "xs" | "sm" | "default"
  className?: string
}) {
  if (action.kind === "mark_paid" || action.kind === "set_rate") {
    const kind = action.kind
    return (
      <Button
        type="button"
        size={size}
        variant={variant}
        className={className}
        onClick={(e) => {
          e.stopPropagation()
          actions.open(kind, target)
        }}
      >
        {action.label}
      </Button>
    )
  }
  const href =
    action.kind === "open_draft"
      ? target.invoice && invoiceHref(target.invoice.id, from)
      : target.period && closeWorkspaceHref(target.projectId, action.blocked?.by.key ?? target.period.key)
  if (!href) return null
  return (
    <Button asChild size={size} variant={variant} className={className}>
      <Link href={href} onClick={(e) => e.stopPropagation()}>
        {action.label}
      </Link>
    </Button>
  )
}

/** The ⋯ menu: files and entries first, then what can be undone. An item that has to wait says why. */
export function PeriodMenu({
  label,
  worksheet,
  onViewEntries,
  onMarkPaid,
  undoItems,
  onUndo,
}: {
  /** Accessible name: "April 2026 actions". */
  label: string
  worksheet?: { projectId: Id<"projects">; row: WorksheetPeriod }
  onViewEntries?: () => void
  onMarkPaid?: () => void
  undoItems: UndoAction[]
  onUndo: (item: UndoAction) => void
}) {
  const exportWorksheet = useWorksheetExport()
  const top = Boolean(worksheet || onViewEntries || onMarkPaid)
  if (!top && undoItems.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} onClick={(e) => e.stopPropagation()}>
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48" onClick={(e) => e.stopPropagation()}>
        {top ? (
          <DropdownMenuGroup>
            {onMarkPaid ? <DropdownMenuItem onSelect={onMarkPaid}>Mark as paid</DropdownMenuItem> : null}
            {onViewEntries ? <DropdownMenuItem onSelect={onViewEntries}>View entries</DropdownMenuItem> : null}
            {worksheet ? (
              <WorksheetMenuItem label="Download worksheet" run={() => exportWorksheet(worksheet.projectId, worksheet.row)} />
            ) : null}
          </DropdownMenuGroup>
        ) : null}
        {top && undoItems.length > 0 ? <DropdownMenuSeparator /> : null}
        {undoItems.length > 0 ? (
          <DropdownMenuGroup>
            {undoItems.map((item) => (
              <DropdownMenuItem
                key={item.kind}
                disabled={item.disabledReason !== undefined}
                variant={item.kind === "void_invoice" || item.kind === "delete_draft" ? "destructive" : "default"}
                onSelect={() => onUndo(item)}
              >
                {item.disabledReason ?? item.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export type WorksheetPeriod = Pick<PeriodRow, "key" | "start" | "end" | "label" | "closeId">

/** The period's worksheet: the close's snapshot when closed, else its date range. */
export function useWorksheetExport() {
  const exportClose = useAction(api.worksheets.exportClose)
  const exportRange = useAction(api.worksheets.exportRange)
  return useCallback(
    (projectId: Id<"projects">, row: WorksheetPeriod) =>
      row.closeId
        ? exportClose({ closeId: row.closeId })
        : exportRange({
            projectId,
            periodStart: row.start,
            periodEnd: row.end,
            periodSlug: row.key,
            periodLabel: row.label,
          }),
    [exportClose, exportRange],
  )
}
