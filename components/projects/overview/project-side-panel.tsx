"use client"

import type { ReactNode } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { ProjectBillingPeriods } from "@/convex/lib/billing/projectPeriods"
import { INVOICE_STATUS_COPY, PERIOD_STATE_COPY, periodPrimaryAction } from "@/convex/lib/billing/periodState"
import {
  ActionButton,
  monthlyReportHref,
  usePeriodActions,
  useWorksheetExport,
  type ActionTarget,
} from "@/components/billing/period-actions"
import { FileLink, Line, Lines, RailSection, WorksheetFile } from "@/components/billing/rail"
import { nextToReview } from "@/components/projects/billing/period-status"
import { Button } from "@/components/ui/button"
import { UserAvatar } from "@/components/user-avatar"
import type { SelectedPeriod } from "@/lib/billing/period-selection"
import { formatHoursShort, formatMinor } from "@/lib/format"
import { useCreateFixedInvoice } from "@/lib/hooks/use-create-fixed-invoice"

type PanelProject = {
  _id: Id<"projects">
  name: string
  billingType: "fixed" | "retainer" | "t_and_m" | "non_billable"
  clientName: string
  teamMembers?: Id<"users">[]
  retainerStatus?: string
  archivedAt?: number
}

/** The project's side column. On Overview it leads with what billing needs and ends with the period's files. */
export function ProjectSidePanel({
  project,
  model,
  selected,
}: {
  project: PanelProject
  model: ProjectBillingPeriods | null
  /** The Overview's period; omitted on the Billing tab, where the table already says it. */
  selected?: SelectedPeriod | null
}) {
  const billable = model !== null && project.billingType !== "non_billable"
  return (
    <div className="flex flex-col gap-4 [&>section+section]:border-t [&>section+section]:border-border-subtle [&>section+section]:pt-4">
      {billable && selected ? <NextBilling project={project} model={model} from={`/projects/${project._id}?period=${selected.key}`} /> : null}
      {billable ? <Terms project={project} model={model} /> : null}
      {billable && selected && project.billingType !== "fixed" ? <Files projectId={project._id} model={model} selected={selected} /> : null}
      <Properties project={project} />
    </div>
  )
}

/** What billing needs from a person, most urgent first; one line and one button each. */
function NextBilling({ project, model, from }: { project: PanelProject; model: ProjectBillingPeriods; from: string }) {
  const actions = usePeriodActions()
  const { create, creating } = useCreateFixedInvoice(project._id, from)
  const { currency, fixed } = model
  const base = { projectId: project._id, projectName: project.name, currency }
  const items: ReactNode[] = []

  const invoiceItem = (status: "past_due" | "draft") => {
    const invoice = model.invoices.find((i) => i.status === status)
    if (!invoice) return
    const period = model.periods.find((p) => p.invoice?.id === invoice.id) ?? null
    const target: ActionTarget = { ...base, period, invoice }
    items.push(
      <BillingItem
        key={status}
        title={invoice.number ?? period?.label ?? "Fixed fee"}
        state={INVOICE_STATUS_COPY[status].chip}
        detail={formatMinor(invoice.totalMinor, currency)}
        action={<ActionButton action={periodPrimaryAction(status, { isCommittable: false })!} target={target} actions={actions} from={from} />}
      />,
    )
  }

  invoiceItem("past_due")
  const next = nextToReview(model.periods)
  if (next?.row.action) {
    const { row, waiting } = next
    const more = waiting > 0 ? `then ${waiting} more ${waiting === 1 ? "period" : "periods"}` : null
    const amount = row.missingRate ? `${formatHoursShort(row.overageMinutes)} over` : formatMinor(row.amountMinor, currency)
    items.push(
      <BillingItem
        key="review"
        title={row.label}
        state={PERIOD_STATE_COPY[row.state].chip}
        detail={[amount, more].filter(Boolean).join(", ")}
        action={<ActionButton action={row.action!} target={{ ...base, period: row, invoice: null }} actions={actions} from={from} />}
      />,
    )
  }
  invoiceItem("draft")
  if (fixed && !fixed.draft && fixed.remainingMinor > 0) {
    items.push(
      <BillingItem
        key="fee"
        title="Fixed fee"
        detail={`${formatMinor(fixed.remainingMinor, currency)} left to invoice`}
        action={
          <Button variant="outline" size="sm" disabled={creating} onClick={() => void create()}>
            Create invoice
          </Button>
        }
      />,
    )
  }

  return (
    <RailSection title="Billing">
      {items.length > 0 ? (
        <div className="flex flex-col gap-4">{items}</div>
      ) : (
        <p className="text-ui text-muted-foreground">Nothing to do right now.</p>
      )}
      {actions.dialogs}
    </RailSection>
  )
}

function BillingItem({ title, state, detail, action }: { title: string; state?: string; detail: string; action: ReactNode }) {
  return (
    <div className="text-ui leading-5">
      <p>
        <span className="font-medium">{title}</span>
        {state ? ` · ${state.toLowerCase()}` : null}
      </p>
      <p className="text-muted-foreground tabular-nums">{detail}</p>
      <div className="mt-2">{action}</div>
    </div>
  )
}

function Terms({ project, model }: { project: PanelProject; model: ProjectBillingPeriods }) {
  const { terms, currency } = model
  const money = (minor: number | null, suffix = "") => (minor === null ? "Not set" : `${formatMinor(minor, currency)}${suffix}`)
  switch (project.billingType) {
    case "retainer":
      return (
        <RailSection title="Retainer">
          <Lines>
            <Line label="Included">
              {terms.includedMinutesPerMonth !== null ? `${formatHoursShort(terms.includedMinutesPerMonth)} / month` : "Not set"}
            </Line>
            <Line label="Fee">{money(terms.monthlyFeeMinor, " / month")}</Line>
            <Line label="Overage rate">{money(terms.overageRateMinor, " / h")}</Line>
            <Line label="Rollover">{terms.rolloverEnabled && terms.cycleLength > 1 ? `Every ${terms.cycleLength} months` : "Off"}</Line>
          </Lines>
        </RailSection>
      )
    case "t_and_m":
      return (
        <RailSection title="Time & materials">
          <Lines>
            <Line label="Rate">{rateRangeLabel(terms.rateRangeMinor, currency) ?? "Not set"}</Line>
            <Line label="Rounding">{terms.roundingMinutes > 1 ? `${terms.roundingMinutes} min per line` : "None"}</Line>
          </Lines>
        </RailSection>
      )
    case "fixed":
      return (
        <RailSection title="Fixed fee">
          <Lines>
            <Line label="Fee">{money(terms.fixedPriceMinor)}</Line>
            <Line label="Invoiced">{formatMinor(model.fixed?.invoicedMinor ?? 0, currency)}</Line>
          </Lines>
        </RailSection>
      )
    case "non_billable":
      return null
  }
}

/** "$95.00 / h" or "$80.00–$120.00 / h" (T&M category rates). */
function rateRangeLabel(range: { min: number; max: number } | null, currency: string): string | null {
  if (!range) return null
  return range.min === range.max
    ? `${formatMinor(range.min, currency)} / h`
    : `${formatMinor(range.min, currency)}–${formatMinor(range.max, currency)} / h`
}

function Files({ projectId, model, selected }: { projectId: Id<"projects">; model: ProjectBillingPeriods; selected: SelectedPeriod }) {
  const exportWorksheet = useWorksheetExport()
  const row = selected.row
  return (
    <RailSection title={`Files for ${selected.label}`}>
      {row?.documents.monthlyReport ? (
        <FileLink href={monthlyReportHref(projectId, row, model.timezoneToday)} label="Period report" kind="PDF" />
      ) : null}
      <WorksheetFile run={() => exportWorksheet(projectId, row ?? { ...selected, closeId: null })} />
    </RailSection>
  )
}

function Properties({ project }: { project: PanelProject }) {
  const { isAuthenticated } = useConvexAuth()
  const refs = useQuery(api.workspaceRefs.get, isAuthenticated ? {} : "skip")
  const members = new Map((refs?.members ?? []).filter((m) => !m.isAgent).map((m) => [m._id, m]))
  const team = (project.teamMembers ?? []).flatMap((id) => members.get(id) ?? [])
  const status = project.archivedAt !== undefined ? "Archived" : project.retainerStatus === "inactive" ? "Inactive" : "Active"
  return (
    <RailSection title="Project">
      <Lines>
        <Line label="Status">{status}</Line>
        <Line label="Client">{project.clientName}</Line>
        <Line label="Team">
          {team.length === 0 ? (
            "None"
          ) : (
            <span className="flex justify-end -space-x-1">
              {team.map((m) => (
                <UserAvatar size="xs" key={m._id} name={m.name} imageUrl={m.imageUrl} className="ring-2 ring-background" />
              ))}
            </span>
          )}
        </Line>
      </Lines>
    </RailSection>
  )
}
