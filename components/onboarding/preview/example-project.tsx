import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { Figure } from "@/components/billing/billing-table"
import { ProjectHead, TaskGroup, TaskLine } from "@/components/onboarding/preview/project-page"
import { RunningNumber } from "@/components/onboarding/preview/running-number"
import { Value } from "@/components/onboarding/preview/value"
import { billingTypeLabel, monthLabel } from "@/convex/lib/billing/labels"
import { formatHoursShort, formatMonthName } from "@/lib/format"
import type { OnboardingForm } from "@/lib/onboarding/form"
import { EXAMPLE_PROJECT_HOURS, exampleProject } from "@/lib/onboarding/preview-numbers"
import { formatRoundAmount } from "@/lib/onboarding/preview-text"
import { cn } from "@/lib/utils"

const ANNA = "Anna Weber"
const BEN = "Ben Fischer"
/** Holds the line under a figure that has nothing to say yet, so nothing below it moves. */
const NO_NOTE = "\u00a0"

/** The Overview of an example project after a month of work: what the two rates leave. */
export function ExampleProject({ form, today }: { form: OnboardingForm; today: string }) {
  const { rate, revenue, profit, marginPercent } = exampleProject(form)
  const money = (amount: number | null) => (amount === null ? null : formatRoundAmount(amount, form.currency))
  const hours = formatHoursShort(EXAMPLE_PROJECT_HOURS * 60)

  return (
    <>
      <ProjectHead name="New website" meta={["NORT", "Northwind", billingTypeLabel({ billingType: "t_and_m" })]} tab="Overview" />
      <div className="shrink-0 px-6">
        <div className="flex items-center gap-2 pt-4.5">
          <ChevronLeftIcon className="size-4 text-muted-foreground" />
          <ChevronRightIcon className="size-4 text-muted-foreground" />
          <h3 className="text-base font-semibold">{monthLabel(today)}</h3>
        </div>
        <dl className="flex flex-wrap justify-between gap-x-4 gap-y-4 pt-4 pb-5.5 whitespace-nowrap @min-[620px]/page:justify-start @min-[620px]/page:gap-x-18">
          <Figure label="Billable time" value={hours} notes={[NO_NOTE]} />
          <Figure
            label="Revenue"
            value={<Value of="billRate" text={money(revenue)} running />}
            notes={[rate === null ? NO_NOTE : `${hours} × ${formatRoundAmount(rate, form.currency)}`]}
          />
          <Figure
            label="Profit"
            value={
              <Value
                of="costRate"
                text={money(profit)}
                running
                className={cn(profit !== null && profit < 0 && "text-destructive")}
              />
            }
            notes={[
              marginPercent === null ? NO_NOTE : <RunningNumber key="margin" text={`${marginPercent}% margin`.replace("-", "−")} />,
            ]}
          />
        </dl>
        <h3 className="mb-2 font-semibold">Work in {formatMonthName(Number(today.slice(5, 7)))}</h3>
        <TaskGroup category="started" count={2}>
          <TaskLine title="Product pages" note="10h" person={ANNA} />
          <TaskLine title="Checkout" note="6h" person={BEN} />
        </TaskGroup>
        <TaskGroup category="completed" count={3}>
          <TaskLine title="Homepage design" note="12h" person={ANNA} />
          <TaskLine title="Theme setup" note="8h" person={BEN} />
          <TaskLine title="Wireframes" note="4h" person={ANNA} />
        </TaskGroup>
      </div>
    </>
  )
}
