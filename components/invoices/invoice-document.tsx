"use client"

import type { FunctionReturnType } from "convex/server"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { InvoiceLineView } from "@/convex/lib/billing/invoiceView"
import { DocumentParties } from "@/components/document/parties"
import { RetainerUsageTable } from "@/components/document/retainer-usage-table"
import { InlineEditable } from "@/components/inline-editable"
import { InvoiceLines, WorkReport, type LineGroup } from "@/components/invoices/invoice-lines"
import { InvoiceMessageBlock } from "@/components/invoices/invoice-message-block"
import { PaymentInstructionsBlock } from "@/components/invoices/payment-instructions-block"
import { formatCurrencyPrecise, formatInvoiceDate, formatInvoiceNumber } from "@/lib/format"
import { getRetainerUsageLabels } from "@/lib/retainerLabels"

export type InvoiceDetail = NonNullable<FunctionReturnType<typeof api.invoices.getInvoice>>

/** The invoice as the client reads it. A draft's texts are edited in place; the numbers come from the close. */
export function InvoiceDocument({ data }: { data: InvoiceDetail }) {
  const { invoice, project, client, brand, retainerUsage, org } = data
  const updateInvoice = useMutation(api.invoices.updateInvoice)
  const readOnly = invoice.status !== "draft"
  const number = invoice.number != null ? formatInvoiceNumber(invoice.prefix, invoice.number) : null
  const { charges, work } = splitLines(data)
  const usage = retainerUsage ? getRetainerUsageLabels(retainerUsage) : null
  const monthlyFee = project?.billingType === "retainer" ? (project.monthlyFee ?? 0) : 0

  return (
    <article className="mx-auto flex w-full max-w-180 flex-col gap-7 rounded-lg bg-card p-5 shadow-md sm:p-9 print:max-w-none print:rounded-none print:p-0 print:shadow-none">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-lg leading-7 font-semibold">
            {readOnly ? "Invoice" : "Draft invoice"} {number}
          </h1>
          <p className="text-ui text-muted-foreground">{project?.name}</p>
          <InlineEditable
            value={invoice.subject ?? ""}
            onSave={async (next) => {
              await updateInvoice({ id: invoice._id, subject: next })
            }}
            ariaLabel="Edit subject"
            placeholder={readOnly ? "" : "Add a subject"}
            errorMessage="Couldn't update the subject"
            readOnly={readOnly}
            className={readOnly ? "text-ui" : "-ml-1.5 text-ui"}
          />
        </div>
        <dl className="grid grid-cols-[auto_auto] gap-x-4 text-ui leading-6">
          <dt className="text-muted-foreground">Issued</dt>
          <dd className="tabular-nums sm:text-right">{formatInvoiceDate(invoice.issueDate)}</dd>
          {invoice.dueDate ? (
            <>
              <dt className="text-muted-foreground">Due</dt>
              <dd className="tabular-nums sm:text-right">{formatInvoiceDate(invoice.dueDate)}</dd>
            </>
          ) : null}
        </dl>
      </header>

      <DocumentParties brand={brand} client={client} />

      <InvoiceLines invoiceId={invoice._id} groups={charges} total={invoice.total} currency={invoice.currency} readOnly={readOnly} />

      {retainerUsage && usage ? (
        <RetainerUsageTable
          rows={retainerUsage.rows}
          total={retainerUsage.total}
          totalLabel={usage.totalLabel}
          balanceLabel={usage.balanceLabel}
          subtitle={usage.subtitle}
          currency={invoice.currency}
          showPayment={false}
        />
      ) : null}

      <WorkReport invoiceId={invoice._id} groups={work} readOnly={readOnly} />

      {monthlyFee > 0 ? (
        <p className="text-xs text-muted-foreground">
          The monthly retainer fee of {formatCurrencyPrecise(monthlyFee, invoice.currency)} is billed separately via Stripe.
        </p>
      ) : null}

      <PaymentInstructionsBlock paymentInstructions={org.paymentInstructions} />
      <InvoiceMessageBlock invoice={invoice} template={org.invoiceMessageTemplate} />
    </article>
  )
}

/**
 * Time & materials charges its time lines. A retainer or a fixed fee charges
 * the overage or the fee, and lists the time as a report without prices.
 */
function splitLines({ categoryGroups, lineItems, project }: InvoiceDetail): { charges: LineGroup[]; work: LineGroup[] } {
  const isTime = (li: InvoiceLineView) => li.lineType === "time"
  const time = categoryGroups
    .map((g) => ({ name: g.categoryName, lines: g.lineItems.filter(isTime) }))
    .filter((g) => g.lines.length > 0)
  const rest = lineItems.filter((li) => !isTime(li))
  const other = rest.length > 0 ? [{ name: "Other", lines: rest }] : []
  return project?.billingType === "t_and_m" || !project
    ? { charges: [...time, ...other], work: [] }
    : { charges: [{ name: "Charges", lines: rest }], work: time }
}
