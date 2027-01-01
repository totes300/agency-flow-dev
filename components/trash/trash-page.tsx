"use client"

import { useState } from "react"
import Link from "next/link"
import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import { DocIcon } from "@/components/docs/doc-icon"
import { EmptyState } from "@/components/empty-state"
import { TasksNavIcon } from "@/components/icons/nav-icons"
import { PageHeader } from "@/components/page-header"
import { SearchBox } from "@/components/task-view/search-box"
import { useTrash } from "@/components/trash/use-trash"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { shortDate } from "@/lib/docs/dates"
import { MAIL_SOURCE, isMail } from "@/lib/docs/mail"
import { docHref, docLabel, whereText } from "@/lib/docs/places"
import { TRASH_DAYS, daysLeft, insideText } from "@/lib/docs/trash"
import { formatHoursShort, pluralize } from "@/lib/format"
import { useLastDefined } from "@/lib/hooks/use-last-defined"
import { cn } from "@/lib/utils"

type Row = FunctionReturnType<typeof api.trash.list>["rows"][number]

const PAGE = 100

/** On a phone the three lines of a row stand under each other, next to its one button. */
const COLUMNS = "grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-3 px-2 md:grid-cols-[1rem_minmax(0,1fr)_minmax(0,1.3fr)_9rem_12rem]"

const counted = (count: number, one: string, many: string) => `${count} ${pluralize(count, one, many)}`

/** "Oven Bakery · 2 emails, on OVEN-12": whose it is first, then what goes and comes with it. */
function whatItIs(row: Row): string {
  if (row.kind === "task") return [row.place, [row.key, row.subtasks > 0 && `${row.subtasks} ${pluralize(row.subtasks, "sub-task", "sub-tasks")}`, row.minutes > 0 && formatHoursShort(row.minutes)].filter(Boolean).join(", ")].filter(Boolean).join(" · ")
  const what = [
    row.emails !== null ? counted(row.emails, "email", "emails") : row.isCalls ? null : row.callSource && !isMail(row.callSource) ? "Call" : "Page",
    row.inside > 0 ? (row.isCalls ? `${insideText(row.inside)} ${pluralize(row.inside, "page", "pages")}` : `${insideText(row.inside)} inside`) : null,
    row.tasks.length > 0 ? `on ${row.tasks.join(", ")}` : null,
  ]
  return [whereText({ ...row, above: [] }), what.filter(Boolean).join(", ")].filter(Boolean).join(" · ")
}

/** What was deleted in the last 30 days, and the way back. */
export function TrashPage() {
  const [find, setFind] = useState("")
  const [limit, setLimit] = useState(PAGE)
  const [now] = useState(() => Date.now())
  const answer = useLastDefined(useQuery(api.trash.list, { find, limit }))
  const { restore, askErase, dialog } = useTrash()
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col">
      <PageHeader title="Trash" description={`Things stay here for ${TRASH_DAYS} days. After that they are deleted forever.`}>
        {find !== "" || (answer && answer.rows.length > 0) ? <SearchBox value={find} onChange={setFind} label="Find in Trash" /> : null}
      </PageHeader>
      {answer === undefined ? (
        <Skeleton className="mt-6 h-40" />
      ) : answer.rows.length === 0 ? (
        <EmptyState
          className="py-10"
          art={find ? "magnifier" : "wastebasket"}
          size={find ? "sm" : "default"}
          title={find ? "Nothing with that name" : "Trash is empty"}
          description={find ? undefined : `Tasks, pages and emails you delete stay here for ${TRASH_DAYS} days.`}
        />
      ) : (
        <>
          <div className={cn(COLUMNS, "mt-5 hidden h-8 text-ui text-muted-foreground md:grid")} aria-hidden>
            <span className="col-start-2">Name</span>
            <span>What it is</span>
            <span>Deleted</span>
            <span className="text-right">Time left</span>
          </div>
          <ul className="text-ui text-muted-foreground max-md:mt-4">
            {answer.rows.map((row) => {
              const left = daysLeft(row.deletedAt, now)
              const name = row.kind === "task" ? row.title : docLabel(row)
              return (
                <li key={row._id} className={cn(COLUMNS, "group/row rounded-lg hover:bg-muted max-md:py-2 md:h-11")}>
                  {row.kind === "task" ? <TasksNavIcon className="size-4 shrink-0" aria-hidden /> : <DocIcon source={row.isCalls ? MAIL_SOURCE : row.callSource} playbooks={row.isPlaybooks} />}
                  {row.kind === "task" ? (
                    <span className="truncate text-sm font-medium text-foreground">{row.title}</span>
                  ) : (
                    <Link href={docHref(row._id)} className="focus-ring truncate rounded-sm text-sm font-medium text-foreground">
                      {docLabel(row)}
                    </Link>
                  )}
                  <span className="truncate max-md:col-start-2">{whatItIs(row)}</span>
                  <span className="truncate max-md:col-start-2">{[shortDate(row.deletedAt), row.deletedBy].filter(Boolean).join(" · ")}</span>
                  <span className="relative flex items-center justify-end max-md:col-start-3 max-md:row-span-3 max-md:row-start-1">
                    <span className={cn("tabular-nums max-md:hidden", row.mayErase && "row-active:opacity-0 pointer-coarse:hidden")}>{counted(left, "day", "days")}</span>
                    <span className={cn("reveal flex items-center gap-1 row-active:opacity-100 md:absolute", row.mayErase ? "right-0" : "right-16")}>
                      <Button variant="outline" size="sm" aria-label={`Restore ${name}`} onClick={() => void restore(row)}>
                        Restore
                      </Button>
                      {row.mayErase ? (
                        <Button variant="quiet" size="sm" className="max-md:hidden" aria-label={`Delete ${name} forever`} onClick={() => askErase(row)}>
                          Delete forever
                        </Button>
                      ) : null}
                    </span>
                  </span>
                </li>
              )
            })}
          </ul>
          {answer.more ? (
            <Button variant="quiet" size="sm" className="mt-1 self-start" onClick={() => setLimit(limit + PAGE)}>
              Show more
            </Button>
          ) : null}
        </>
      )}
      {dialog}
    </div>
  )
}
