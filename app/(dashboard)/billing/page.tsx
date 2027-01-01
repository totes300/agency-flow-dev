"use client"

import { useState, type ReactNode } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useConvexAuth, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { INVOICE_STATUS_COPY, type InvoiceDisplayStatus } from "@/convex/lib/billing/periodState"
import { MoneyFigures } from "@/components/billing/billing-table"
import { InvoiceList, RetainerList, ToDoList, displayStatusOf } from "@/components/billing/hub-lists"
import { usePeriodActions } from "@/components/billing/period-actions"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/empty-state"
import { SearchBox } from "@/components/task-view/search-box"
import { TASK_VIEW_PANEL_CLASS } from "@/components/task-view/task-view-skeleton"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsScroller, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { formatInvoiceNumber, formatMonthName } from "@/lib/format"

const VIEWS = ["todo", "invoices", "retainers"] as const
type View = (typeof VIEWS)[number]
const STATUSES = Object.keys(INVOICE_STATUS_COPY) as InvoiceDisplayStatus[]

/**
 * /billing: what needs a person now (To do), every invoice, and where each
 * retainer stands today. URL: ?view=invoices|retainers, ?status= on Invoices.
 */
export default function BillingPage() {
  const { isAuthenticated } = useConvexAuth()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const hub = useQuery(api.billingViews.getHub, isAuthenticated ? {} : "skip")
  const invoices = useQuery(api.invoices.listAllInvoices, isAuthenticated ? {} : "skip")
  const actions = usePeriodActions()
  const [query, setQuery] = useState("")

  const view = VIEWS.find((v) => v === params.get("view")) ?? "todo"
  const status = STATUSES.find((s) => s === params.get("status")) ?? null
  const href = (v: View, s: InvoiceDisplayStatus | null = null) => {
    const next = new URLSearchParams()
    if (v !== "todo") next.set("view", v)
    if (s) next.set("status", s)
    return next.size > 0 ? `${pathname}?${next}` : pathname
  }
  const from = href(view, status)

  const term = query.trim().toLowerCase()
  const matches = (...values: (string | null | undefined)[]) => !term || values.some((v) => v?.toLowerCase().includes(term))

  let content: ReactNode
  if (!hub || (view === "invoices" && !invoices)) {
    content = <ListSkeleton />
  } else if (view === "todo") {
    const rows = hub.rows.filter((r) => matches(r.projectName, r.clientName, r.invoice?.number))
    content = (
      <>
        <MoneyFigures totals={hub.totals} retainerFees={hub.retainers.length > 0} />
        {rows.length > 0 ? (
          <>
            <ToDoList rows={rows} todayStr={hub.today} actions={actions} from={from} />
            <p className="px-4 pt-3.5 pb-8 text-xs text-muted-foreground md:px-6">
              Retainer periods with nothing to invoice close automatically on the 5th of the next month.
            </p>
          </>
        ) : term ? (
          <NoResults onClear={() => setQuery("")} />
        ) : (
          <EmptyState art="calendarCup" title="All caught up" description={nextReview(hub.today)} />
        )}
      </>
    )
  } else if (view === "invoices") {
    const found = (invoices ?? []).filter((i) =>
      matches(i.projectName, i.clientName, i.number != null ? formatInvoiceNumber(i.prefix, i.number) : "Draft"),
    )
    const count = (s: InvoiceDisplayStatus) => found.filter((i) => displayStatusOf(i, hub.today) === s).length
    const rows = status ? found.filter((i) => displayStatusOf(i, hub.today) === status) : found
    content = (
      <>
        {invoices?.length ? (
          <div className="overflow-x-auto px-3 py-2">
            <ToggleGroup
              type="single"
              size="sm"
              spacing={1}
              aria-label="Invoice status"
              value={status ?? "all"}
              onValueChange={(v) => v && router.replace(href("invoices", v === "all" ? null : (v as InvoiceDisplayStatus)))}
            >
              <ToggleGroupItem value="all">All</ToggleGroupItem>
              {STATUSES.map((s) => (
                <ToggleGroupItem key={s} value={s}>
                  {INVOICE_STATUS_COPY[s].chip}
                  {count(s) > 0 ? <span className="text-muted-foreground tabular-nums">{count(s)}</span> : null}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        ) : null}
        {rows.length > 0 ? (
          <InvoiceList invoices={rows} todayStr={hub.today} actions={actions} from={from} />
        ) : term ? (
          <NoResults onClear={() => setQuery("")} />
        ) : status && invoices?.length ? (
          <EmptyState
            art="invoicePaid"
            title={`No ${INVOICE_STATUS_COPY[status].chip.toLowerCase()} invoices`}
            action={
              <Button variant="outline" onClick={() => router.replace(href("invoices"))}>
                Show all
              </Button>
            }
          />
        ) : (
          <EmptyState art="invoice" title="No invoices yet" description="Create a draft from a reviewed period." />
        )}
      </>
    )
  } else {
    const rows = hub.retainers.filter((r) => matches(r.projectName, r.clientName))
    content =
      rows.length > 0 ? (
        <RetainerList rows={rows} />
      ) : term ? (
        <NoResults onClear={() => setQuery("")} />
      ) : (
        <EmptyState art="hourglass" title="No retainers yet" description="Projects with included hours show up here." />
      )
  }

  return (
    <div data-full-bleed data-fill className={TASK_VIEW_PANEL_CLASS}>
      <h1 className="sr-only">Billing</h1>
      <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 px-3 py-2">
        <Tabs value={view} onValueChange={(v) => router.push(href(v as View))}>
          <TabsScroller value={view}>
            <TabsList variant="pill" aria-label="Billing lists">
              <TabsTrigger value="todo">
                To do <Count n={hub?.rows.length} />
              </TabsTrigger>
              <TabsTrigger value="invoices">
                Invoices <Count n={invoices?.length} />
              </TabsTrigger>
              <TabsTrigger value="retainers">
                Retainers <Count n={hub?.retainers.length} />
              </TabsTrigger>
            </TabsList>
          </TabsScroller>
        </Tabs>
        <div className="ml-auto">
          <SearchBox value={query} onChange={setQuery} label="Search billing" />
        </div>
      </div>
      <div className="@container flex min-h-0 flex-1 flex-col overflow-auto *:shrink-0">{content}</div>
      {actions.dialogs}
    </div>
  )
}

function Count({ n }: { n: number | undefined }) {
  return n ? <span className="font-normal text-muted-foreground tabular-nums">{n}</span> : null
}

/** "December can be reviewed from January 1." */
function nextReview(todayStr: string): string {
  const m = Number(todayStr.split("-")[1])
  return `${formatMonthName(m)} can be reviewed from ${formatMonthName((m % 12) + 1)} 1.`
}

function NoResults({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState
      art="magnifier"
      size="sm"
      title="No matching results"
      action={
        <Button variant="outline" size="sm" onClick={onClear}>
          Clear search
        </Button>
      }
    />
  )
}

function ListSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading billing">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="flex h-10 items-center gap-4 border-b border-border-subtle px-6">
          <Skeleton className="h-3.5 w-48" />
          <Skeleton className="h-3.5 w-28 @max-3xl:hidden" />
          <Skeleton className="ml-auto h-3.5 w-20" />
        </div>
      ))}
    </div>
  )
}
