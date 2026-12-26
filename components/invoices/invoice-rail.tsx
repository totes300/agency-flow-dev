"use client"

import { useRef, useState, type ReactNode } from "react"
import { useMutation } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { periodSubjectLabel } from "@/convex/lib/billing/labels"
import { invoiceDisplayStatus, periodUndoActions } from "@/convex/lib/billing/periodState"
import { lateLabel, listDate } from "@/components/billing/billing-table"
import { PeriodMenu, usePeriodActions, useWorksheetExport, type ActionTarget } from "@/components/billing/period-actions"
import { InvoiceStateChip } from "@/components/billing/period-state-chip"
import { FileButton, Line, Lines, RailHint, RailSection, RailSections, RailTotal, WorksheetFile } from "@/components/billing/rail"
import { InlineEditableNumber } from "@/components/inline-editable"
import { CompanyDetailsDialog } from "@/components/invoices/company-details-dialog"
import type { InvoiceDetail } from "@/components/invoices/invoice-document"
import { Button } from "@/components/ui/button"
import { DatePicker } from "@/components/ui/date-picker"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import {
  formatCurrencyPrecise,
  formatDateToYMDOrUndefined,
  formatInvoiceNumber,
  getCurrencySymbol,
  parseYMDToLocalDate,
} from "@/lib/format"
import { toastError } from "@/lib/toast-helpers"

/** The invoice page's side column: the amount, the next step and what can be changed. Returns its button on its own for the narrow layout. */
export function useInvoiceRail(data: InvoiceDetail): { rail: ReactNode; button: ReactNode; dialogs: ReactNode } {
  const { invoice, project, brand, period, nextNumber, today } = data
  const changeStatus = useMutation(api.invoices.changeInvoiceStatus)
  const exportWorksheet = useWorksheetExport()
  const actions = usePeriodActions()
  const [issuing, setIssuing] = useState(false)
  const [companyOpen, setCompanyOpen] = useState(false)

  const number = invoice.number != null ? formatInvoiceNumber(invoice.prefix, invoice.number) : null
  const status = invoiceDisplayStatus(invoice.status, invoice.dueDate, today)
  const span = period ? { key: period.start.slice(0, 7), start: period.start, end: period.end, label: periodSubjectLabel(period.start, period.end) } : null
  const target: ActionTarget = {
    projectId: invoice.projectId,
    projectName: project?.name ?? "",
    currency: invoice.currency,
    period: span,
    invoice: { id: invoice._id, number, totalMinor: invoice.totalMinor },
  }
  const draft = invoice.status === "draft"
  const sellerMissing = !brand?.brandName?.trim()

  async function issue() {
    setIssuing(true)
    try {
      await changeStatus({ id: invoice._id, newStatus: "invoiced" })
      toast.success(`${number ?? nextNumber ?? "Invoice"} issued. Nothing was sent.`, {
        action: {
          label: "Undo",
          onClick: () =>
            void changeStatus({ id: invoice._id, newStatus: "draft" }).catch((err) => toastError(err, "Couldn't revert to draft")),
        },
      })
    } catch (err) {
      toastError(err, "Couldn't issue the invoice")
    } finally {
      setIssuing(false)
    }
  }

  const button = draft ? (
    sellerMissing ? (
      <Button className="w-full" onClick={() => setCompanyOpen(true)}>
        Add company details
      </Button>
    ) : (
      <Button className="w-full" disabled={issuing} onClick={() => void issue()}>
        {issuing ? <Spinner data-icon="inline-start" /> : null}
        {number ? `Reissue ${number}` : "Issue invoice"}
      </Button>
    )
  ) : invoice.status === "invoiced" ? (
    <Button className="w-full" onClick={() => actions.open("mark_paid", target)}>
      Mark as paid
    </Button>
  ) : null

  const hint = draft
    ? sellerMissing
      ? "An invoice needs a seller name before it can be issued."
      : `${number ? "Keeps its number." : `Gets number ${nextNumber}.`} Nothing is sent to the client.`
    : status === "past_due" && invoice.dueDate
      ? <span className="text-destructive">{lateLabel(invoice.dueDate, today)}</span>
      : invoice.status === "paid" && data.paidOn
        ? `Paid ${listDate(data.paidOn, today)}`
        : null

  const fee = project?.billingType === "fixed" ? (project.fixedPrice ?? 0) : 0
  const feeLine = data.lineItems.find((li) => li.lineType === "fixed")

  const rail = (
    <>
      <div className="flex min-h-7 items-center justify-between gap-2 text-ui">
        <InvoiceStateChip status={status} />
        <PeriodMenu
          label={`${number ?? "Draft"} actions`}
          undoItems={status === "void" ? [] : periodUndoActions(status, { draftNumbered: number !== null })}
          onUndo={(item) => actions.undo(target, item)}
        />
      </div>
      <RailTotal>{formatCurrencyPrecise(invoice.total, invoice.currency)}</RailTotal>
      {button ? <div className="mt-4 max-lg:hidden">{button}</div> : null}
      {hint ? <RailHint>{hint}</RailHint> : null}
      <RailSections>
        {draft ? <Dates invoice={invoice} /> : null}
        {draft && fee > 0 && feeLine ? (
          <FeeShare lineId={feeLine._id} amount={feeLine.amount} fee={fee} invoiced={data.fixedBilled} currency={invoice.currency} />
        ) : null}
        <RailSection title="Files">
          <FileButton label="Invoice" kind="PDF" onClick={() => window.print()} />
          {invoice.closeId && span ? (
            <WorksheetFile run={() => exportWorksheet(invoice.projectId, { ...span, closeId: invoice.closeId! })} />
          ) : null}
        </RailSection>
        <InternalNote invoice={invoice} />
      </RailSections>
    </>
  )
  const dialogs = (
    <>
      {actions.dialogs}
      <CompanyDetailsDialog open={companyOpen} onOpenChange={setCompanyOpen} />
    </>
  )
  return { rail, button, dialogs }
}

function Dates({ invoice }: { invoice: InvoiceDetail["invoice"] }) {
  const updateInvoice = useMutation(api.invoices.updateInvoice)
  function save(field: "issueDate" | "dueDate", date: Date | undefined) {
    const value = formatDateToYMDOrUndefined(date) ?? null
    if (field === "issueDate" && value === null) return
    void updateInvoice({ id: invoice._id, [field]: value }).catch((err) => toastError(err, "Couldn't change the date"))
  }
  return (
    <section>
      <FieldGroup className="grid grid-cols-2 gap-3">
        <Field>
          <FieldLabel htmlFor="invoice-issue-date">Issue date</FieldLabel>
          <DatePicker
            id="invoice-issue-date"
            value={parseYMDToLocalDate(invoice.issueDate)}
            onChange={(d) => save("issueDate", d)}
            size="sm"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="invoice-due-date">Due date</FieldLabel>
          <DatePicker
            id="invoice-due-date"
            value={invoice.dueDate ? parseYMDToLocalDate(invoice.dueDate) : undefined}
            onChange={(d) => save("dueDate", d)}
            size="sm"
          />
        </Field>
      </FieldGroup>
    </section>
  )
}

const cents = (n: number) => Math.round(n * 100) / 100

/** How much of a fixed fee this draft bills. */
function FeeShare({
  lineId,
  amount,
  fee,
  invoiced,
  currency,
}: {
  lineId: Id<"invoiceLineItems">
  amount: number
  fee: number
  invoiced: number
  currency: string
}) {
  const setFixedAmount = useMutation(api.billingInvoices.setFixedAmount)
  const open = cents(fee - invoiced)
  /** Rejects when the amount is refused; the field then goes back to the stored one. */
  const save = async (value: number) => {
    if (cents(value) !== cents(amount)) await setFixedAmount({ lineId, amount: cents(value) })
  }
  const shares = [
    { label: "25%", value: Math.min(cents(fee * 0.25), open) },
    { label: "50%", value: Math.min(cents(fee * 0.5), open) },
    { label: "All that is left", value: open },
  ]
  return (
    <RailSection title="Fixed fee">
      <Lines>
        <Line label="Fee">{formatCurrencyPrecise(fee, currency)}</Line>
        {invoiced > 0 ? <Line label="Already invoiced">{formatCurrencyPrecise(invoiced, currency)}</Line> : null}
        <Line label="This invoice">
          <InlineEditableNumber
            value={amount}
            onSave={save}
            ariaLabel="Edit the invoiced amount"
            errorMessage="Couldn't change the amount"
            prefix={getCurrencySymbol(currency)}
          />
        </Line>
        <Line label="Left after it" total>
          {formatCurrencyPrecise(cents(open - amount), currency)}
        </Line>
      </Lines>
      <div className="mt-2 flex gap-1.5">
        {shares.map(({ label, value }) => (
          <Button
            key={label}
            type="button"
            variant="outline"
            size="xs"
            disabled={value <= 0 || cents(value) === cents(amount)}
            onClick={() => void save(value).catch((err) => toastError(err, "Couldn't change the amount"))}
          >
            {label}
          </Button>
        ))}
      </div>
    </RailSection>
  )
}

/** A note only the workspace sees. Saves on blur; a failed save keeps the text. */
function InternalNote({ invoice }: { invoice: InvoiceDetail["invoice"] }) {
  const updateInvoice = useMutation(api.invoices.updateInvoice)
  const saved = invoice.note ?? ""
  const [text, setText] = useState(saved)
  const [synced, setSynced] = useState(saved)
  const saving = useRef(false)
  // Another tab's change shows up here unless this one is being typed.
  if (saved !== synced) {
    setSynced(saved)
    if (text === synced) setText(saved)
  }

  async function save() {
    const next = text.trim()
    if (saving.current || next === saved) return
    saving.current = true
    try {
      await updateInvoice({ id: invoice._id, note: next })
    } catch (err) {
      toastError(err, "Couldn't save the note")
    } finally {
      saving.current = false
    }
  }

  if (invoice.status !== "draft") {
    return saved ? (
      <RailSection title="Internal note">
        <p className="text-ui whitespace-pre-wrap">{saved}</p>
      </RailSection>
    ) : null
  }
  return (
    <RailSection title="Internal note">
      <Textarea
        aria-label="Internal note"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => void save()}
        placeholder="Only your team sees this"
        rows={2}
        inputSize="sm"
        className="resize-none"
      />
    </RailSection>
  )
}
