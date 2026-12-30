"use client"

import type { ReactNode } from "react"
import { api } from "@/convex/_generated/api"
import { ProjectsNavIcon } from "@/components/icons/nav-icons"
import { BILLING_NAMES, type ProjectPreview } from "@/components/task-view/peek/peek-model"
import { PeekShell, type ShellProps } from "@/components/task-view/peek/peek-shell"
import type { ClientRef, ProjectRef } from "@/components/task-view/row-model"
import { firstName, formatMinutes, formatMonthName } from "@/lib/format"
import { hueColor } from "@/lib/hues"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { cn } from "@/lib/utils"

/** Which project the client's name stands for, and how it is doing. Members get no hours: the server leaves them out. */
export function ProjectPeek({ project, client, ...shell }: ShellProps & { project: ProjectRef; client: ClientRef | null }) {
  const { data } = useOptionalQuery(api.projects.hoverCard, { projectId: project._id })
  if (!data) return null
  const { billingType, hours, activeTasks, team } = data
  const names = team.names.map(firstName).join(", ")

  return (
    <PeekShell {...shell}>
      <p className="flex items-center gap-1.75">
        <ProjectsNavIcon size={14} className="shrink-0" style={{ color: hueColor(client?.color) }} />
        <span className="min-w-0 truncate font-medium text-foreground">{project.name}</span>
        <span className="ml-auto shrink-0 pl-2.5 text-2xs tracking-wide">{project.code}</span>
      </p>
      {/* A long client name is cut before the terms are. */}
      <p className="mt-px flex text-xs leading-4.5 whitespace-pre">
        {client ? <span className="min-w-0 truncate">{client.name}</span> : null}
        {client ? " · " : null}
        {BILLING_NAMES[billingType]}
        {project.archived ? " · Archived" : null}
      </p>
      <div className="mt-2.5 -mb-0.75 flex items-center gap-3.5 border-t border-border-subtle pt-2 text-xs leading-5 whitespace-nowrap">
        {hours ? <Hours hours={hours} /> : null}
        <Figure value={activeTasks} label="active" />
        {names ? (
          <span className="ml-auto truncate">
            {names}
            {team.more > 0 ? ` +${team.more}` : null}
          </span>
        ) : null}
      </div>
    </PeekShell>
  )
}

function Hours({ hours }: { hours: NonNullable<ProjectPreview["hours"]> }) {
  if (hours.kind === "month") {
    return <Figure value={formatMinutes(hours.minutes)} label={`in ${formatMonthName(Number(hours.month.slice(5, 7)), "short")}`} />
  }
  if (hours.kind === "total") return <Figure value={formatMinutes(hours.minutes)} label="used" />
  const { used, budget } = hours
  const isOver = used > budget
  return (
    <span className="group/budget flex items-center gap-1.5">
      <BudgetRing share={used / budget} isOver={isOver} />
      {/* Pointed at, what is left turns into what is used. */}
      <span className="grid *:col-start-1 *:row-start-1 *:transition *:duration-150 *:ease-snap motion-reduce:*:transition-none">
        <span className="group-hover/budget:-translate-y-0.75 group-hover/budget:opacity-0">
          <Figure value={formatMinutes(Math.abs(budget - used))} label={isOver ? "over" : "left"} isOver={isOver} />
        </span>
        <span className="translate-y-0.75 opacity-0 group-hover/budget:translate-y-0 group-hover/budget:opacity-100">
          <Figure value={formatMinutes(used)} label="used" />
        </span>
      </span>
    </span>
  )
}

function Figure({ value, label, isOver = false }: { value: ReactNode; label: string; isOver?: boolean }) {
  return (
    <span>
      <span className={isOver ? "text-destructive" : "text-foreground"}>{value}</span> {label}
    </span>
  )
}

function BudgetRing({ share, isOver }: { share: number; isOver: boolean }) {
  const length = 2 * Math.PI * 6.25
  return (
    <svg width={13} height={13} viewBox="0 0 16 16" fill="none" strokeWidth={2} className="shrink-0" aria-hidden="true">
      <circle cx={8} cy={8} r={6.25} className="stroke-border" />
      {share > 0 ? (
        <circle
          cx={8}
          cy={8}
          r={6.25}
          className={cn(isOver ? "stroke-destructive" : "stroke-primary")}
          strokeLinecap="round"
          strokeDasharray={`${Math.min(1, share) * length} ${length * 2}`}
          transform="rotate(-90 8 8)"
        />
      ) : null}
    </svg>
  )
}
