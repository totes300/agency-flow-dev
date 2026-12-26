"use client"

import { Fragment } from "react"
import { PlusIcon, Trash2Icon } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import type { InvoiceLineView } from "@/convex/lib/billing/invoiceView"
import { InlineEditable, InlineEditableNumber } from "@/components/inline-editable"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCurrencyPrecise, formatHoursShort, getCurrencySymbol } from "@/lib/format"
import { useInvoiceLineActions } from "@/lib/hooks/use-invoice-line-actions"
import { cn } from "@/lib/utils"

const TABLE = "text-ui [&_td]:px-1.5 sm:[&_td]:px-3 [&_td:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th]:h-8 [&_th]:px-1.5 sm:[&_th]:px-3 [&_th]:text-xs [&_th]:font-normal [&_th]:text-muted-foreground [&_th:first-child]:pl-0 [&_th:last-child]:pr-0 [&_tr]:border-border-subtle [&_tr]:hover:bg-transparent"

/** The minutes a time or overage line stands for; `quantity` is the same in hours, rounded to two decimals. */
const lineMinutes = (li: InvoiceLineView) => li.quantityMinutes ?? Math.round(li.quantity * 60)
const lineTime = (li: InvoiceLineView) => formatHoursShort(lineMinutes(li))

export type LineGroup = { name: string; lines: InvoiceLineView[] }

/**
 * What the invoice charges, and the total. Time comes from the close and is
 * never edited here: a draft can rename a line and add its own ones.
 */
export function InvoiceLines({
  invoiceId,
  groups,
  total,
  currency,
  readOnly,
}: {
  invoiceId: Id<"invoices">
  /** A group's name is shown when there is more than one. */
  groups: LineGroup[]
  total: number
  currency: string
  readOnly: boolean
}) {
  const actions = useInvoiceLineActions(invoiceId)
  const symbol = getCurrencySymbol(currency)
  const money = (amount: number) => formatCurrencyPrecise(amount, currency)
  // A flat price has no time or rate to show.
  const priced = groups.some((g) => g.lines.some((li) => li.lineType !== "fixed"))
  const columns = priced ? 4 : 2

  function row(li: InvoiceLineView) {
    const manual = li.lineType === "manual"
    const editable = manual && !readOnly
    return (
      <TableRow key={li._id} className="group">
        <TableCell className="w-full max-w-0 min-w-24 whitespace-normal">
          <div className="flex items-center gap-1">
            <InlineEditable
              value={li.description}
              onSave={(val) => actions.rename(li._id, val)}
              readOnly={readOnly}
              ariaLabel="Edit description"
              errorMessage="Couldn't rename the line"
              className={cn(!readOnly && "-ml-1.5")}
            />
            {editable ? (
              <Button
                type="button"
                variant="quiet"
                size="icon-sm"
                aria-label="Remove line"
                className="reveal group-hover:opacity-100 print:hidden"
                onClick={() => actions.removeManual(li._id)}
              >
                <Trash2Icon />
              </Button>
            ) : null}
          </div>
        </TableCell>
        {priced ? (
          <>
            <TableCell className="text-right tabular-nums">
              {editable ? (
                <InlineEditableNumber
                  value={li.quantity}
                  onSave={(val) => actions.updateManual(li._id, "quantity", val)}
                  ariaLabel="Edit quantity"
                  errorMessage="Couldn't update the line"
                />
              ) : manual ? (
                li.quantity
              ) : li.lineType === "fixed" ? null : (
                lineTime(li)
              )}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {editable ? (
                <InlineEditableNumber
                  value={li.unitPrice}
                  onSave={(val) => actions.updateManual(li._id, "unitPrice", val)}
                  ariaLabel="Edit price"
                  errorMessage="Couldn't update the line"
                  prefix={symbol}
                />
              ) : li.lineType === "fixed" ? null : (
                money(li.unitPrice)
              )}
            </TableCell>
          </>
        ) : null}
        <TableCell className="text-right font-medium tabular-nums">{money(li.amount)}</TableCell>
      </TableRow>
    )
  }

  return (
    <section>
      <Table className={TABLE}>
        <TableHeader>
          <TableRow>
            <TableHead>Description</TableHead>
            {priced ? (
              <>
                <TableHead className="text-right">Time</TableHead>
                <TableHead className="text-right">Rate</TableHead>
              </>
            ) : null}
            <TableHead className="text-right">Amount</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="[&_tr:last-child]:border-b">
          {groups.map((g, i) => (
            // Two groups can share a name: time without a category and the manual lines are both "Other".
            <Fragment key={`${i}:${g.name}`}>
              {groups.length > 1 ? (
                <TableRow>
                  <TableCell colSpan={columns} className="pt-4 font-medium">
                    {g.name}
                  </TableCell>
                </TableRow>
              ) : null}
              {g.lines.map(row)}
            </Fragment>
          ))}
        </TableBody>
        <TableFooter className="border-0 bg-transparent">
          <TableRow className="border-0">
            <TableCell colSpan={columns - 1} className="pt-3 text-sm font-semibold">
              Total
            </TableCell>
            <TableCell className="pt-3 text-right text-sm font-semibold tabular-nums">{money(total)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
      {readOnly ? null : (
        <Button variant="quiet" size="sm" className="-ml-2 print:hidden" onClick={actions.addManual}>
          <PlusIcon data-icon="inline-start" />
          Add line
        </Button>
      )}
    </section>
  )
}

/** The work behind a retainer or fixed fee: time per task, without prices. */
export function WorkReport({
  invoiceId,
  groups,
  readOnly,
}: {
  invoiceId: Id<"invoices">
  groups: LineGroup[]
  readOnly: boolean
}) {
  const actions = useInvoiceLineActions(invoiceId)
  if (groups.length === 0) return null
  return (
    <section>
      <h2 className="mb-1 text-ui font-medium">Work done</h2>
      <Table className={TABLE}>
        <TableHeader>
          <TableRow>
            <TableHead>Task</TableHead>
            <TableHead className="text-right">Time</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map((g, i) => (
            // Two groups can share a name: time without a category and the manual lines are both "Other".
            <Fragment key={`${i}:${g.name}`}>
              {groups.length > 1 ? (
                <TableRow>
                  <TableCell className="pt-4 font-medium">{g.name}</TableCell>
                  <TableCell className="pt-4 text-right font-medium tabular-nums">
                    {formatHoursShort(g.lines.reduce((sum, li) => sum + lineMinutes(li), 0))}
                  </TableCell>
                </TableRow>
              ) : null}
              {g.lines.map((li) => (
                <TableRow key={li._id}>
                  <TableCell className="w-full max-w-0 whitespace-normal">
                    <InlineEditable
                      value={li.description}
                      onSave={(val) => actions.rename(li._id, val)}
                      readOnly={readOnly}
                      ariaLabel="Edit description"
                      errorMessage="Couldn't rename the line"
                      className={cn(!readOnly && "-ml-1.5")}
                    />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{lineTime(li)}</TableCell>
                </TableRow>
              ))}
            </Fragment>
          ))}
        </TableBody>
      </Table>
    </section>
  )
}
