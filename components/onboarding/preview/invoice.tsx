import type { ReactNode } from "react"
import { Cell, DocumentTable, HeadCell, LINES_BODY, type DocumentSize } from "@/components/onboarding/preview/document-table"
import { RetainerUsage } from "@/components/onboarding/preview/retainer-usage"
import { Value, type PreviewField } from "@/components/onboarding/preview/value"
import { TableBody, TableFooter, TableHeader, TableRow } from "@/components/ui/table"
import type { Currency } from "@/convex/lib/constants"
import { addDaysToDateString } from "@/convex/lib/todayPlan"
import { formatCurrencyPrecise, formatHoursShort, formatInvoiceDate, formatInvoiceNumber } from "@/lib/format"
import type { PreviewInvoice } from "@/lib/onboarding/preview-numbers"
import { cn } from "@/lib/utils"

export const FIRST_INVOICE_NUMBER = formatInvoiceNumber("INV-", 1)
/** What a new workspace gives its clients to pay. */
const PAYMENT_DAYS = 30

const SIZE: Record<DocumentSize, { page: string; title: string; party: string; small: string; rows: string; total: string }> = {
  window: {
    page: "gap-6.5 p-7 text-ui @min-[641px]/page:px-9 @min-[641px]/page:pt-8 @min-[641px]/page:pb-9",
    title: "text-lg leading-7",
    party: "text-sm",
    small: "text-xs leading-4.25",
    rows: "[&_td]:h-9",
    total: "text-sm [&_td]:h-11",
  },
  phone: {
    page: "gap-4.5 px-4.5 py-5 text-2xs",
    title: "text-line",
    party: "text-xs",
    small: "text-3xs",
    rows: "[&_td]:h-7.5",
    total: "text-xs [&_td]:h-9",
  },
}


/** The app's invoice document (`components/invoices/invoice-document.tsx`), without what is edited or queried. */
export function Invoice({
  invoice,
  companyName,
  clientName,
  projectName,
  currency,
  today,
  fields = {},
  size = "window",
}: {
  invoice: PreviewInvoice
  companyName: string
  clientName: string
  projectName: string
  currency: Currency
  today: string
  /** The form fields these numbers come from. */
  fields?: { rate?: PreviewField; amount?: PreviewField; total?: PreviewField }
  size?: DocumentSize
}) {
  const { lines, total, flat, retainer } = invoice
  const styles = SIZE[size]
  const small = cn(styles.small, "text-muted-foreground")
  const money = (amount: number | null) => (amount === null ? null : formatCurrencyPrecise(amount, currency))

  return (
    <article
      className={cn("mx-auto flex w-full max-w-160 flex-col rounded-lg bg-card shadow-md ring-1 ring-border", styles.page)}
    >
      <header className="flex flex-wrap justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-35">
          <h2 className={cn("font-semibold whitespace-nowrap", styles.title)}>Invoice {FIRST_INVOICE_NUMBER}</h2>
          <p className="text-muted-foreground wrap-anywhere">{projectName}</p>
        </div>
        <dl className="grid shrink-0 grid-cols-[auto_auto] content-start gap-x-4 leading-6 whitespace-nowrap">
          <dt className="text-muted-foreground">Issued</dt>
          <dd className="text-right tabular-nums">{formatInvoiceDate(today)}</dd>
          <dt className="text-muted-foreground">Due</dt>
          <dd className="text-right tabular-nums">{formatInvoiceDate(addDaysToDateString(today, PAYMENT_DAYS))}</dd>
        </dl>
      </header>

      <div className="grid grid-cols-2 gap-6">
        <Party label="From" labelClassName={small} className={styles.party}>
          <Value of="companyName" text={companyName} placeholder="Your company" />
        </Party>
        <Party label="Bill to" labelClassName={small} className={styles.party}>
          {clientName}
        </Party>
      </div>

      <DocumentTable size={size}>
        <TableHeader>
          <TableRow>
            <HeadCell>Description</HeadCell>
            {flat ? null : (
              <>
                <HeadCell>Time</HeadCell>
                <HeadCell className={RATE_COLUMN[size]}>Rate</HeadCell>
              </>
            )}
            <HeadCell>Amount</HeadCell>
          </TableRow>
        </TableHeader>
        <TableBody className={cn(LINES_BODY, styles.rows)}>
          {lines.map((line) => (
            <TableRow key={line.description}>
              <Cell>{line.description}</Cell>
              {flat ? null : (
                <>
                  <Cell className="text-muted-foreground">
                    <Value text={line.minutes === null ? null : formatHoursShort(line.minutes)} />
                  </Cell>
                  <Cell className={cn("text-muted-foreground", RATE_COLUMN[size])}>
                    <Value of={fields.rate} text={money(line.rate)} />
                  </Cell>
                </>
              )}
              <Cell className="font-medium">
                <Value of={fields.amount} text={money(line.amount)} running />
              </Cell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter className={cn("border-0 bg-transparent font-semibold", styles.total)}>
          <TableRow>
            <Cell>Total</Cell>
            {flat ? null : (
              <>
                <Cell />
                <Cell className={RATE_COLUMN[size]} />
              </>
            )}
            <Cell>
              <Value of={fields.total} text={money(total)} running />
            </Cell>
          </TableRow>
        </TableFooter>
      </DocumentTable>

      {retainer ? (
        <>
          <RetainerUsage usage={retainer.usage} size={size} smallClassName={small} />
          {retainer.fee === null ? null : (
            <p className={small}>
              The monthly retainer fee of <Value of="monthlyFee" text={money(retainer.fee)} /> is billed separately.
            </p>
          )}
        </>
      ) : null}
    </article>
  )
}

function Party({
  label,
  labelClassName,
  className,
  children,
}: {
  label: string
  labelClassName: string
  className: string
  children: ReactNode
}) {
  return (
    <div className="min-w-0">
      <p className={labelClassName}>{label}</p>
      <p className={cn("mt-1 font-semibold wrap-anywhere", className)}>{children}</p>
    </div>
  )
}

/** A narrow page gives up the rate before it cuts an amount. */
const RATE_COLUMN: Record<DocumentSize, string> = { window: "hidden @min-[641px]/page:table-cell", phone: "hidden" }
