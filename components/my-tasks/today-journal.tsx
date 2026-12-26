"use client"

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type MouseEvent, type Ref } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { DragDropProvider } from "@dnd-kit/react"
import { isSortable, useSortable } from "@dnd-kit/react/sortable"
import { Accessibility, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom"
import { CloudOffIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { EmptyState } from "@/components/empty-state"
import {
  doneSummary,
  emptyMessage,
  isDraft,
  moveInOrder,
  rememberPlaces,
  trackedSummary,
  type TodayEntry,
  type TodayListResult,
} from "@/components/my-tasks/today-model"
import { TodayRow, type TodayRowProps } from "@/components/my-tasks/today-row"
import { TODAY_PAGE_CLASS, TodayJournalSkeleton } from "@/components/my-tasks/today-skeleton"
import { useChecks } from "@/components/my-tasks/use-checks"
import type { TodayListData } from "@/components/my-tasks/use-today-list"
import { useTodayWrites } from "@/components/my-tasks/use-today-writes"
import { WritingLine, type Suggestion } from "@/components/my-tasks/writing-line"
import { RollingDigits } from "@/components/rolling-digits"
import type { RefIndex, TaskRowDTO, TaskRowModel } from "@/components/task-view/row-model"
import { dropOutdatedUndo, offerUndo } from "@/components/task-view/use-set-status"
import { useGlide } from "@/lib/hooks/use-glide"
import { useLastDefined } from "@/lib/hooks/use-last-defined"
import { useTimerTick } from "@/lib/hooks/use-timer"
import { lastInputWasKey, play, useLastInput } from "@/lib/motion"
import { cn } from "@/lib/utils"

/** The whole line is the handle: 5px with a mouse, so a click still opens; a short press on touch, so the page still scrolls. */
const DRAG_SENSORS = [
  PointerSensor.configure({
    activationConstraints: (event) =>
      event.pointerType === "touch"
        ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
        : [new PointerActivationConstraints.Distance({ value: 5 })],
    preventActivation: (event) => event.target instanceof Element && event.target.closest("[data-no-drag]") !== null,
  }),
]

const SUGGESTIONS = 5
const SEARCH_DEBOUNCE_MS = 200

/** What the page's keyboard asks of the list. */
export type TodayJournalHandle = {
  /** T */
  write: () => void
  /** D */
  checkOff: (taskId: Id<"tasks">) => void
  /** Alt+↑ / Alt+↓ */
  move: (taskId: Id<"tasks">, step: 1 | -1) => void
}

/**
 * My Tasks → Today (docs/prd-my-tasks-journal.md §4): the day as a plain list,
 * a line to write the next task on, and what is done below it. It lies on the
 * sheet; the only card is the panel beside it.
 */
export function TodayJournal({
  ref,
  list,
  index,
  today,
  focusedId,
  openId,
  narrow,
  onOpen,
  onClose,
  onFocusRow,
}: {
  ref: Ref<TodayJournalHandle>
  list: TodayListData
  index: RefIndex | null
  /** The client's calendar day. */
  today: string
  focusedId: Id<"tasks"> | null
  openId: string | null
  /** An open task takes the space beside it. */
  narrow: boolean
  onOpen: (taskId: Id<"tasks">) => void
  /** Closes the open task. */
  onClose: () => void
  onFocusRow: (taskId: Id<"tasks"> | null) => void
}) {
  if (list.failed) {
    return (
      <EmptyState
        className="h-full"
        icon={CloudOffIcon}
        title="Today couldn't load"
        description="Your plan is safe. Reload the page, or try again in a moment."
      />
    )
  }
  if (!list.result || !index) return <TodayJournalSkeleton />
  return (
    <LoadedJournal
      ref={ref}
      list={list}
      result={list.result}
      index={index}
      today={today}
      focusedId={focusedId}
      openId={openId}
      narrow={narrow}
      onOpen={onOpen}
      onClose={onClose}
      onFocusRow={onFocusRow}
    />
  )
}

function LoadedJournal({
  ref,
  list,
  result,
  index,
  today,
  focusedId,
  openId,
  narrow,
  onOpen,
  onClose,
  onFocusRow,
}: Omit<Parameters<typeof TodayJournal>[0], "index"> & { result: TodayListResult; index: RefIndex }) {
  const { sections, openIds } = list
  const writes = useTodayWrites({ today, index })
  const listRef = useRef<HTMLUListElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const armGlide = useGlide(listRef)
  const [announcement, setAnnouncement] = useState("")
  useLastInput()

  /** Where every row stood: a finished one that is opened again goes back there. */
  const places = useRef<readonly TodayEntry[]>([])
  useEffect(() => {
    places.current = rememberPlaces(places.current, result.today)
  }, [result.today])
  const checks = useChecks((taskId) => {
    const row = sections.today.find((r) => r.task._id === taskId)
    if (!row) return Promise.resolve()
    armGlide()
    return writes.checkOff(row.task)
  })
  const { checked } = checks

  const reopen = (taskId: Id<"tasks">) => {
    if (checks.takeBack(taskId)) return
    armGlide()
    void writes.uncheck(taskId, places.current)
  }
  /** Z takes back the last one, for as long as the list is on screen. */
  const withdrawUndo = useRef<(() => void) | null>(null)
  useEffect(() => () => withdrawUndo.current?.(), [])
  const checkOff = (taskId: Id<"tasks">) => {
    checks.check(taskId)
    withdrawUndo.current = offerUndo(taskId, () => {
      reopen(taskId)
      onFocusRow(taskId)
    })
  }
  const toggleDone = (row: TaskRowModel) => {
    const taskId = row.task._id
    if (checked.has(taskId) || row.isClosed) {
      dropOutdatedUndo(taskId)
      reopen(taskId)
    } else if (openIds.includes(taskId)) checkOff(taskId)
  }

  /** Open rows that stay: the ticked ones are on their way out. */
  const staying = openIds.filter((id) => !checked.has(id))
  /** The keyboard stays where it was when its row leaves: on the task that takes the place. */
  const passFocus = (taskId: Id<"tasks">) => {
    // A control clicked or tabbed to earlier must not go along with the row.
    const active = document.activeElement
    if (active instanceof HTMLElement && listRef.current?.contains(active)) active.blur()
    const place = staying.indexOf(taskId)
    onFocusRow(staying[place + 1] ?? staying[place - 1] ?? null)
  }

  const notToday = async (row: TaskRowModel, line: HTMLElement) => {
    const at = {
      place: result.today.findIndex((e) => e.taskId === row.task._id),
      from: sections.from.get(row.task._id) ?? null,
      by: result.today.find((e) => e.taskId === row.task._id)?.by ?? null,
    }
    if (lastInputWasKey()) passFocus(row.task._id)
    if (openId === row.task._id) onClose()
    await play(line, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(10px)" }], {
      duration: 130,
      easing: "snap",
      hold: true,
    })
    armGlide()
    void writes.notToday(row.task, at, armGlide)
  }

  useImperativeHandle(ref, () => ({
    write: () => inputRef.current?.focus(),
    checkOff: (taskId) => {
      if (!staying.includes(taskId)) return
      checkOff(taskId)
      passFocus(taskId)
    },
    move: (taskId, step) => {
      checks.flush()
      const from = staying.indexOf(taskId)
      const next = moveInOrder(staying, from, from + step)
      if (!next) return
      void writes.reorder(next)
      onFocusRow(taskId)
      setAnnouncement(`Moved to ${from + step + 1} of ${next.length}`)
    },
  }))

  /** The end of a drag is a click on what lies under the pointer. It opens nothing; the next press is a new one. */
  const dragged = useRef(false)
  const swallowDragClick = (e: MouseEvent) => {
    // Enter on a control is a click without a count.
    if (!dragged.current || e.detail === 0) return
    dragged.current = false
    e.preventDefault()
    e.stopPropagation()
  }

  const summary = doneSummary(result.summary, openIds.length - staying.length)
  const message = emptyMessage(sections.today.length, sections.done.length)

  const rowProps = (row: TaskRowModel): TodayRowProps => {
    const taskId = row.task._id
    return {
      row,
      from: sections.from.get(taskId) ?? null,
      by: sections.by.get(taskId) ?? null,
      news: result.news[taskId],
      today: result.date,
      done: row.isClosed || checked.has(taskId),
      focused: focusedId === taskId,
      open: openId === taskId,
      narrow,
      draft: isDraft(taskId),
      onToggleDone: () => toggleDone(row),
      onOpen: () => onOpen(taskId),
      onNotToday: (line) => void notToday(row, line),
      onFocus: () => onFocusRow(taskId),
    }
  }

  return (
    <section aria-label="Tasks for today" className={cn(TODAY_PAGE_CLASS, "pointer-motion")}>
      <p className="min-h-5 text-ui text-muted-foreground tabular-nums">
        <span aria-live="polite">
          {summary ? (
            <>
              <RollingDigits value={summary.done} className="inline-flex" />
              {summary.total}
            </>
          ) : null}
        </span>
        <TrackedToday savedMinutes={result.summary.trackedMinutes} separated={summary !== null} />
      </p>
      {message ? <p className="mt-2.5 mb-1 text-sm text-muted-foreground">{message}</p> : null}

      <DragDropProvider
        sensors={DRAG_SENSORS}
        // It would make each line a button to a screen reader; the keyboard's way is Alt+↑ and Alt+↓.
        plugins={(defaults) => defaults.filter((plugin) => plugin !== Accessibility)}
        onBeforeDragStart={() => {
          dragged.current = true
        }}
        onDragStart={checks.hold}
        onDragEnd={(event) => {
          const { source } = event.operation
          if (!event.canceled && isSortable(source)) {
            // By the task itself: the list may have changed since the drag began.
            const next = moveInOrder(openIds, openIds.findIndex((id) => id === source.id), source.index)
            if (next) void writes.reorder(next)
          }
          checks.flush()
        }}
      >
        <ul
          ref={listRef}
          className="relative mt-2 -ml-2.5"
          onPointerDownCapture={() => {
            dragged.current = false
          }}
          onClickCapture={swallowDragClick}
        >
          {/* One array: a row that is checked off stays the same row, so it can glide and keeps the focus. */}
          {[
            ...sections.today.map((row, i) => (
              <SortableRow key={row.task._id} position={i} {...rowProps(row)} />
            )),
            <li key="write" data-glide="write">
              <TodayWritingLine
                inputRef={inputRef}
                openIds={openIds}
                index={index}
                today={result.date}
                onCreate={writes.create}
                onPick={(task) => {
                  armGlide()
                  void writes.add(task)
                }}
              />
            </li>,
            <li key="gap" aria-hidden="true" className="h-4.5" />,
            ...sections.done.map((row, i) => (
              <SortableRow key={row.task._id} position={sections.today.length + i} {...rowProps(row)} />
            )),
          ]}
        </ul>
      </DragDropProvider>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </section>
  )
}

/** The time of the day so far, a running timer included: it alone follows the clock, and is not read out every minute. */
function TrackedToday({ savedMinutes, separated }: { savedMinutes: number; separated: boolean }) {
  const { elapsedMs } = useTimerTick()
  const tracked = trackedSummary(savedMinutes, elapsedMs)
  return (
    <>
      {tracked && separated ? " · " : null}
      <RollingDigits value={tracked} className="inline-flex" />
      {tracked ? " tracked" : null}
    </>
  )
}

/** Every line, so checking one off does not make it another component; only the open ones can be dragged. */
function SortableRow({ position, ...props }: TodayRowProps & { position: number }) {
  const { ref, isDragging } = useSortable({
    id: props.row.task._id,
    index: position,
    disabled: props.done || props.draft,
  })
  return <TodayRow {...props} ref={ref} isDragging={isDragging} />
}

/** The writing line with the caller's own open tasks to pick from: the ones due first, or what matches the words. */
function TodayWritingLine({
  openIds,
  index,
  ...props
}: {
  openIds: readonly Id<"tasks">[]
  index: RefIndex
} & Omit<Parameters<typeof WritingLine>[0], "suggestions" | "onAsk">) {
  const { isAuthenticated } = useConvexAuth()
  const [asked, setAsked] = useState<string | null>(null)
  const [search, setSearch] = useState<string | null>(null)
  useEffect(() => {
    // The first list comes at once; while writing, it waits for a pause.
    const id = setTimeout(() => setSearch(asked), asked ? SEARCH_DEBOUNCE_MS : 0)
    return () => clearTimeout(id)
  }, [asked])

  const found = useQuery(
    api.tasks.queries.pickerCandidates,
    isAuthenticated && search !== null
      ? { search: search || undefined, includeSubtasks: true, assignedToMe: true, excludeIds: [...openIds], limit: SUGGESTIONS }
      : "skip",
  )
  // The last ones stay while the next ones load.
  const shown = useLastDefined(found)
  const suggestions = useMemo(() => {
    const onList = new Set(openIds)
    const clientOf = (task: TaskRowDTO) => {
      const clientId = task.clientId ?? (task.projectId ? index.projectById.get(task.projectId)?.clientId : null)
      return clientId ? (index.clientById.get(clientId)?.name ?? null) : null
    }
    return (shown ?? []).filter((t) => !onList.has(t._id)).map((task): Suggestion => ({ task, client: clientOf(task) }))
  }, [index, openIds, shown])

  return <WritingLine {...props} suggestions={suggestions} onAsk={setAsked} />
}
