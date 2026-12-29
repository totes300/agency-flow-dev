import { MoreHorizontalIcon, PlayIcon } from "lucide-react"
import type { ReactNode } from "react"
import { StatusIcon } from "@/components/icons/status-icon"
import { GROUP_BAR_CLASS, GroupHeaderContent } from "@/components/task-view/group-header"
import { ButtonLook } from "@/components/onboarding/preview/button-look"
import { UserAvatar } from "@/components/user-avatar"
import { DEFAULT_STATUS_SEED, statusIconFor, type TaskCategory } from "@/convex/tasks/model"
import { cn } from "@/lib/utils"

type Tab = "Overview" | "Tasks"

const TABS = ["Overview", "Brief", "Sitemap", "Tasks", "Docs", "Time", "Billing", "Settings"]
const BILLABLE_TABS = ["Time", "Billing"]

/** The head of a project page: its name, one quiet line about it, and its sections. */
export function ProjectHead({ name, meta, tab, billable = true }: { name: ReactNode; meta: ReactNode[]; tab: Tab; billable?: boolean }) {
  const [code, ...rest] = meta
  return (
    <>
      <div className="flex shrink-0 items-start gap-3 px-6 pt-4.5">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-medium tracking-tight wrap-anywhere">{name}</h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-muted-foreground">
            <span className="font-mono text-xs">{code}</span>
            {rest.map((part, i) => (
              // A dot belongs to the part after it, so a long name never leaves one behind.
              <span key={i} className="flex min-w-0 gap-2 wrap-anywhere">
                <span>&middot;</span>
                <span className="min-w-0">{part}</span>
              </span>
            ))}
          </div>
        </div>
        <ButtonLook size="icon-sm" shape="pill">
          <MoreHorizontalIcon />
        </ButtonLook>
      </div>
      <div className="mt-3.5 flex shrink-0 gap-1.5 overflow-hidden border-b border-border-subtle px-6 pb-3.5 text-ui">
        {TABS.filter((title) => billable || !BILLABLE_TABS.includes(title)).map((title) => (
          <span
            key={title}
            data-active={title === tab || undefined}
            className="flex h-7 shrink-0 items-center rounded-full bg-card px-3 text-muted-foreground ring-1 ring-border ring-inset data-active:bg-accent data-active:font-medium data-active:text-foreground data-active:ring-transparent"
          >
            {title}
          </span>
        ))}
      </div>
    </>
  )
}

/** Tasks of one status, under the status a new workspace has for that kind of work. */
export function TaskGroup({ category, count, children }: { category: TaskCategory; count: number; children: ReactNode }) {
  const inCategory = DEFAULT_STATUS_SEED.filter((status) => status.category === category)
  const index = inCategory.findIndex((status) => status.isDefault)
  const { name, color } = inCategory[index]
  return (
    <>
      <div className={cn(GROUP_BAR_CLASS, "-mx-2")}>
        <GroupHeaderContent
          label={name}
          count={count}
          icon={<StatusIcon icon={statusIconFor(category, index, inCategory.length)} color={color} />}
        />
      </div>
      {children}
    </>
  )
}

/** One task: its title, then either a value or the timer, then who does it. */
export function TaskLine({ title, note, person }: { title: ReactNode; note?: string; person: string }) {
  return (
    <div className="flex h-10.5 items-center gap-4 pr-0.5 pl-7.5 text-ui">
      <span className="-m-0.75 min-w-0 flex-1 truncate p-0.75">{title}</span>
      {note ? (
        <span className="text-muted-foreground tabular-nums">{note}</span>
      ) : (
        <span className="grid size-6.5 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
          <PlayIcon className="ml-px size-2.5" strokeWidth={0} fill="currentColor" />
        </span>
      )}
      <UserAvatar size="xs" name={person} />
    </div>
  )
}
