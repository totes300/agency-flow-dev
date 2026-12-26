"use client"

import { useState } from "react"
import { useQuery } from "convex/react"
import { PlusNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { MAX_RANGE_DAYS } from "@/convex/lib/planHours"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import { addDaysYmd, formatSegmentRange, mondayOfYmd } from "@/lib/planner"
import { firstDayToTakeOff, formatDayCount, timeOffLabel } from "@/lib/planner-side"
import type { AnchorRect, PlannerSideProps, TimeOffDraft } from "../contract"
import { ListGroupBar, ListGroupNote } from "./list-group-bar"
import { TaskListSkeleton } from "./task-list"
import { TimeOffEditor } from "./time-off-editor"
import { TimeOffIcon } from "./time-off-icon"

type Editing = { anchor: AnchorRect; personName: string; target: Id<"timeOff"> | TimeOffDraft }

const EVERYONE = "Everyone"

/** Who is off from this week on, per person, then the public holidays. */
export function TimeOffTab({
  todayYmd,
  actions,
  onShowOnBoard,
}: Pick<PlannerSideProps, "todayYmd" | "actions" | "onShowOnBoard">) {
  const [editing, setEditing] = useState<Editing | null>(null)
  const thisMonday = mondayOfYmd(todayYmd)
  const year = Number(todayYmd.slice(0, 4))
  // Further back than what is listed: the length of a time off that has started
  // needs the public holidays inside it.
  const overview = useQuery(api.timeOff.overview, { year, fromDate: addDaysYmd(thisMonday, -MAX_RANGE_DAYS) })
  if (!overview) return <TaskListSkeleton />

  const all = [...overview.people.flatMap((person) => person.entries), ...overview.everyone.entries]

  const groupProps = (userId: Id<"users"> | null, personName: string, entries: readonly VisibleTimeOff[]) => ({
    name: personName,
    entries: entries.filter((entry) => entry.endDate >= thisMonday),
    onAdd: (anchor: AnchorRect) => {
      const day = firstDayToTakeOff(userId, todayYmd, all)
      const kind = userId ? ({ kind: "vacation" } as const) : ({ kind: "holiday", name: "Holiday" } as const)
      setEditing({ anchor, personName, target: { userId, ...kind, startDate: day, endDate: day } })
    },
    onOpen: (entry: VisibleTimeOff, anchor: AnchorRect) => {
      onShowOnBoard(entry.startDate, entry.userId)
      if (entry.canEdit) setEditing({ anchor, personName, target: entry._id })
    },
  })

  return (
    <div className="flex flex-col gap-1.5">
      {overview.people.map(({ user, vacationDays, canEdit, entries }) => (
        <TimeOffGroup
          key={user._id}
          {...groupProps(user._id, user.name, entries)}
          canAdd={canEdit}
          note={
            <ListGroupNote title={`Vacation days taken or planned in ${year}`}>
              {formatDayCount(vacationDays)} in {year}
            </ListGroupNote>
          }
        />
      ))}
      <TimeOffGroup
        {...groupProps(null, EVERYONE, overview.everyone.entries)}
        canAdd={overview.everyone.canEdit}
      />
      {editing ? (
        <OpenEditor
          editing={editing}
          entries={all}
          actions={actions}
          onClose={() => setEditing(null)}
          onShowOnBoard={onShowOnBoard}
        />
      ) : null}
    </div>
  )
}

/** The editor on the entry as it is saved right now; gone when the entry is (an undo, somebody else). */
function OpenEditor({
  editing: { anchor, personName, target },
  entries,
  actions,
  onClose,
  onShowOnBoard,
}: {
  editing: Editing
  entries: readonly VisibleTimeOff[]
  onClose: () => void
} & Pick<PlannerSideProps, "actions" | "onShowOnBoard">) {
  const shared = { personName, anchor, timeOff: entries, actions, onClose }
  if (typeof target !== "string") {
    return (
      <TimeOffEditor {...shared} value={{ draft: target }} onAdded={(day) => onShowOnBoard(day, target.userId)} />
    )
  }
  const entry = entries.find((candidate) => candidate._id === target)
  return entry ? <TimeOffEditor {...shared} key={target} value={{ entry }} /> : null
}

function TimeOffGroup({
  name,
  note,
  entries,
  canAdd,
  onAdd,
  onOpen,
}: {
  name: string
  note?: React.ReactNode
  entries: readonly VisibleTimeOff[]
  canAdd: boolean
  onAdd: (anchor: AnchorRect) => void
  onOpen: (entry: VisibleTimeOff, anchor: AnchorRect) => void
}) {
  return (
    <section aria-label={name}>
      <ListGroupBar>
        <span className="min-w-0 truncate">{name}</span>
        {note}
        {canAdd ? (
          <Button
            variant="quiet"
            size="icon-xs"
            className="-mr-1 ml-auto hover:bg-accent"
            aria-label={`Add time off for ${name}`}
            title="Add time off"
            onClick={(event) => onAdd(event.currentTarget.getBoundingClientRect())}
          >
            <PlusNavIcon />
          </Button>
        ) : null}
      </ListGroupBar>
      {entries.length === 0 ? (
        <p className="px-2.5 py-1.5 text-ui text-muted-foreground">Nothing coming up</p>
      ) : (
        <ul>
          {entries.map((entry) => (
            <li key={entry._id}>
              <button
                type="button"
                onClick={(event) => onOpen(entry, event.currentTarget.getBoundingClientRect())}
                className="focus-ring flex h-8.5 w-full items-center gap-2 rounded-md px-2.5 text-left text-ui hover:bg-muted"
              >
                <TimeOffIcon kind={entry.kind} className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">{timeOffLabel(entry)}</span>
                <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">
                  {formatSegmentRange(entry.startDate, entry.endDate)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
