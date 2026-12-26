"use client"

import { useRef, useState } from "react"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { useOrganization } from "@clerk/nextjs"
import { addDays, previousFriday } from "date-fns"
import { ArrowLeftIcon, ClockIcon, CornerDownLeftIcon, PlayIcon } from "lucide-react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { DatePanel, type DatePreset } from "@/components/date-panel"
import { useStartTimer } from "@/components/task-view/use-toggle-task-timer"
import { EntryBillableToggle, EntryCategoryMenu } from "@/components/time/entry-fields"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Option } from "@/components/ui/option"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { UserAvatar } from "@/components/user-avatar"
import { MAX_ENTRY_MINUTES, QUICK_DURATIONS, splitDurationAndNote } from "@/lib/duration"
import { formatDateToYMD, formatHoursShort, formatShortDate, parseYMDToLocalDate } from "@/lib/format"
import { useOrgTimezone } from "@/lib/hooks/use-org-timezone"
import { useTimerActions } from "@/lib/hooks/use-timer"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"
import { anchorStartedAt, formatClock, getYMDInTimezone, tzWallToEpoch } from "@/lib/workday"

const DATE_PRESETS: DatePreset[] = [
  { label: "Today", icon: ClockIcon, getDate: (d) => d },
  { label: "Yesterday", icon: ArrowLeftIcon, getDate: (d) => addDays(d, -1) },
  { label: "2 days ago", icon: ArrowLeftIcon, getDate: (d) => addDays(d, -2) },
  { label: "Last Friday", icon: ArrowLeftIcon, getDate: (d) => previousFriday(d) },
]

/** `today` is the workspace's day, not the browser's. */
function dayLabel(date: string, today: string): string {
  if (date === today) return "Today"
  const todayDate = parseYMDToLocalDate(today)
  if (todayDate && date === formatDateToYMD(addDays(todayDate, -1))) return "Yesterday"
  return formatShortDate(date)
}

/** When the work ended, in minutes before now. */
const ENDED_PRESETS = [
  { minutesAgo: 0, label: "Ended just now" },
  { minutesAgo: 15, label: "Ended 15 minutes ago" },
  { minutesAgo: 30, label: "Ended 30 minutes ago" },
  { minutesAgo: 60, label: "Ended 1 hour ago" },
] as const

/** The time of day of an entry: counted back from now, or started at a clock time ("HH:MM"). */
type When = { minutesAgo: number } | { startedAt: string }

/** The start as an epoch. A clock time is the workspace's, so the start stays on `date` there (server invariant). */
function computeStartedAt(when: When, durationMinutes: number, date: string, timezone: string): number {
  if ("startedAt" in when) {
    const [year, month, day] = date.split("-").map(Number)
    const [hour, minute] = when.startedAt.split(":").map(Number)
    return tzWallToEpoch(year, month, day, hour, minute, 0, timezone)
  }
  // Counted as one stretch, so it is cut at midnight and never lands on the day before.
  return anchorStartedAt(date, durationMinutes + when.minutesAgo, timezone)
}

/**
 * Logging time in one line: the time first, then what was done ("1h 30m header
 * fixes"), Enter. The part read as time is marked while typing. Everything
 * under the line has a good default. Shared by the time popover and the task's
 * Time tab; the entries themselves are the caller's.
 */
export function TimeLogForm({
  taskId,
  isBillable,
  autoFocus = false,
  variant = "popover",
  onSaved,
  onStartTimer,
}: {
  taskId: Id<"tasks">
  isBillable: boolean
  autoFocus?: boolean
  /** "popover" fills the surface it is in; "embedded" sits on a page as a field of its own. */
  variant?: "popover" | "embedded"
  /** Called after a successful save. Form already resets internally. */
  onSaved?: () => void
  /** Called after the play button successfully starts the timer. */
  onStartTimer?: () => void
}) {
  const { isAuthenticated } = useConvexAuth()
  const { membership } = useOrganization()
  const { isRunningOn } = useTimerActions()
  const startTimer = useStartTimer()
  const createEntry = useMutation(api.timeEntries.create)
  const currentUser = useQuery(api.users.current, isAuthenticated ? {} : "skip")
  const { timezone, isReady: timezoneReady } = useOrgTimezone()
  const isAdmin = membership?.role === "org:admin"

  const inputRef = useRef<HTMLInputElement>(null)
  const [line, setLine] = useState("")
  const [billable, setBillable] = useState(isBillable)
  // Explicit billing-category override. Undefined = let the server resolve via
  // the member-default chain; the menu still shows the resolved pre-fill.
  const [categoryId, setCategoryId] = useState<Id<"workCategories"> | undefined>()
  // Derived: an explicit pick wins, otherwise the workspace's today. Computed
  // while rendering, so it is right across midnight and timezone changes.
  const [pickedDate, setPickedDate] = useState<string | null>(null)
  const [when, setWhen] = useState<When>({ minutesAgo: 0 })
  const [selectedUserId, setSelectedUserId] = useState<Id<"users"> | null>(null)
  const [dateOpen, setDateOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const today = getYMDInTimezone(new Date(), timezone)
  const date = pickedDate ?? today

  // Members load for everyone: admins pick from them, and the entry owner's
  // default billing category comes from here.
  const members = useQuery(api.orgMembers.listOrgMembers, isAuthenticated ? {} : "skip")
  const categories = useQuery(api.workCategories.list, isAuthenticated ? { includeArchived: true } : "skip")
  const taskCategoryId = useQuery(api.tasks.getWorkCategoryId, isAuthenticated ? { taskId } : "skip")

  const ownerId = selectedUserId ?? currentUser?._id
  const owner = members?.find((m) => m._id === ownerId)
  const onBehalfOf = isAdmin && selectedUserId ? owner : undefined

  // Mirrors the server chain: explicit pick ?? the OWNER's default ?? the
  // task's category. Only an explicit pick is sent.
  const ownerDefaultCategoryId = owner?.defaultWorkCategoryId
  const shownCategoryId = categoryId ?? ownerDefaultCategoryId ?? taskCategoryId ?? undefined
  // Until these load, "No category" would be a guess.
  const categoryReady =
    categories !== undefined && members !== undefined && currentUser !== undefined && taskCategoryId !== undefined
  const taskCategory = categories?.find((c) => c._id === taskCategoryId)
  const categoryHint =
    taskCategory && ownerDefaultCategoryId && shownCategoryId === ownerDefaultCategoryId && ownerDefaultCategoryId !== taskCategoryId
      ? `${onBehalfOf ? "Their" : "Your"} default · task is ${taskCategory.name}`
      : undefined

  const { minutes: typedMinutes, durationText, note } = splitDurationAndNote(line)
  const tooLong = typedMinutes !== null && typedMinutes > MAX_ENTRY_MINUTES
  const minutes = tooLong ? null : typedMinutes
  const error =
    line.trim() === "" || minutes !== null
      ? null
      : tooLong
        ? "One entry can be 24 hours at most"
        : "Start with the time: 1h 30m, 45m, 1:30 or 1,5"
  const spokenDuration = minutes === null ? "" : formatHoursShort(minutes)
  const readAs = spokenDuration && spokenDuration !== durationText.trim().toLowerCase() ? spokenDuration : null

  // Back to the line after every pick, so Enter always saves.
  function focusLine(event?: Event) {
    event?.preventDefault()
    inputRef.current?.focus()
  }

  function resetForm() {
    setBillable(isBillable)
    setCategoryId(undefined)
    setSelectedUserId(null)
    setPickedDate(null)
    setWhen({ minutesAgo: 0 })
  }

  async function handleSave() {
    if (saving || minutes === null || !timezoneReady) return
    setSaving(true)
    try {
      await createEntry({
        taskId,
        durationMinutes: minutes,
        // Computed now, not at the last render.
        startedAt: computeStartedAt(when, minutes, date, timezone),
        note: note || undefined,
        isBillable: billable,
        date,
        ...(isAdmin && selectedUserId ? { userId: selectedUserId } : {}),
        ...(categoryId ? { workCategoryId: categoryId } : {}),
      })
      toast.success(`${formatHoursShort(minutes)} logged${onBehalfOf ? ` for ${onBehalfOf.name}` : ""}`)
      resetForm()
      // What was typed while it saved is the next entry's.
      setLine((current) => (current === line ? "" : current))
      onSaved?.()
    } catch (err) {
      toastError(err, "Failed to log time")
    } finally {
      setSaving(false)
    }
  }

  async function handleStartTimer() {
    if (await startTimer(taskId)) onStartTimer?.()
  }

  return (
    <div
      className={cn(
        "flex flex-col",
        variant === "embedded" && "rounded-lg border border-border bg-card transition-colors focus-within:border-ring",
      )}
    >
      <div className="flex items-center gap-2 pt-2.5 pr-2.5 pl-3.5 text-base">
        <DurationLine
          ref={inputRef}
          value={line}
          onChange={setLine}
          markedText={minutes === null ? "" : durationText}
          invalid={error !== null}
          autoFocus={autoFocus}
          onSubmit={() => void handleSave()}
        />
        {isRunningOn(taskId) ? null : (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="quiet" size="icon-sm" onClick={() => void handleStartTimer()} aria-label="Start timer instead">
                <PlayIcon fill="currentColor" strokeWidth={0} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Start timer instead</TooltipContent>
          </Tooltip>
        )}
      </div>
      {error ? (
        <p role="alert" className="px-3.5 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <div className="flex items-center gap-0.5 px-2 pt-1 pb-2">
        {QUICK_DURATIONS.map((quick) => (
          <Button
            key={quick.label}
            variant="quiet"
            size="xs"
            aria-pressed={minutes === quick.minutes}
            onClick={() => {
              setLine(note ? `${quick.label} ${note}` : `${quick.label} `)
              focusLine()
            }}
          >
            {quick.label}
          </Button>
        ))}
        {readAs ? <span className="ml-auto pr-2 text-xs text-muted-foreground tabular-nums">= {readAs}</span> : null}
      </div>

      <div className="flex items-center gap-2 border-t border-border-subtle py-2 pr-2 pl-1.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 max-md:gap-0 max-md:[&>button]:px-1">
          {isAdmin && members ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="quiet" size="xs" className="px-1" aria-label={`Time of ${owner?.name ?? "you"}`} title={owner?.name}>
                  <UserAvatar size="xs" name={owner?.name ?? "You"} imageUrl={owner?.imageUrl} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56" onCloseAutoFocus={focusLine}>
                <DropdownMenuRadioGroup
                  value={ownerId ?? ""}
                  onValueChange={(id) => setSelectedUserId(id === currentUser?._id ? null : (id as Id<"users">))}
                >
                  {members.map((member) => (
                    <DropdownMenuRadioItem key={member._id} value={member._id}>
                      <UserAvatar size="xs" name={member.name} imageUrl={member.imageUrl} />
                      <span className="min-w-0 truncate">{member.name}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}

          <Popover open={dateOpen} onOpenChange={setDateOpen}>
            <PopoverTrigger asChild>
              {/* Until the timezone is known, a day could be picked that is still ahead in the workspace. */}
              <Button variant="quiet" size="xs" disabled={!timezoneReady} aria-label={`Date: ${dayLabel(date, today)}`}>
                {dayLabel(date, today)}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start" onCloseAutoFocus={focusLine}>
              <DatePanel
                value={date}
                onSelect={(next) => {
                  setPickedDate(next === today ? null : next)
                  // "15 minutes ago" says nothing about another day.
                  setWhen((current) => ("startedAt" in current ? current : { minutesAgo: 0 }))
                  setDateOpen(false)
                }}
                presets={DATE_PRESETS}
                today={today}
                disableFuture
              />
            </PopoverContent>
          </Popover>

          <WhenMenu
            when={when}
            onChange={setWhen}
            minutes={minutes}
            date={date}
            isToday={date === today}
            timezone={timezone}
            disabled={!timezoneReady}
            onCloseAutoFocus={focusLine}
          />
          {categoryReady ? (
            <EntryCategoryMenu value={shownCategoryId} onChange={setCategoryId} hint={categoryHint} onCloseAutoFocus={focusLine} />
          ) : null}
          {isBillable ? (
            <EntryBillableToggle
              value={billable}
              onChange={(next) => {
                setBillable(next)
                focusLine()
              }}
            />
          ) : null}
        </div>
        <Button size="sm" onClick={() => void handleSave()} disabled={saving || minutes === null || !timezoneReady}>
          Save
          <CornerDownLeftIcon aria-hidden className="max-md:hidden" />
        </Button>
      </div>
    </div>
  )
}

/**
 * The one text field. A copy of the text lies under it, invisible but for a
 * soft mark behind the part that is read as time, and scrolls along with it.
 */
function DurationLine({
  ref,
  value,
  onChange,
  markedText,
  invalid,
  autoFocus,
  onSubmit,
}: {
  ref: React.RefObject<HTMLInputElement | null>
  value: string
  onChange: (value: string) => void
  markedText: string
  invalid: boolean
  autoFocus: boolean
  onSubmit: () => void
}) {
  const markRef = useRef<HTMLDivElement>(null)
  const lead = markedText.length - markedText.trimStart().length
  return (
    <div className="relative min-w-0 flex-1">
      <div ref={markRef} aria-hidden className="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre text-transparent">
        <span>{markedText.slice(0, lead)}</span>
        <span className="rounded-xs bg-primary/10">{markedText.slice(lead)}</span>
        <span>{value.slice(markedText.length)}</span>
      </div>
      <Input
        ref={ref}
        type="text"
        variant="ghost"
        inputSize="inherit"
        className="relative"
        placeholder="1h 30m and what you did"
        aria-label="Time and note"
        aria-invalid={invalid || undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => {
          if (markRef.current) markRef.current.scrollLeft = e.currentTarget.scrollLeft
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return
          e.preventDefault()
          onSubmit()
        }}
      />
    </div>
  )
}

/** When it was: the span the entry will have, and a menu to move it. */
function WhenMenu({
  when,
  onChange,
  minutes,
  date,
  isToday,
  timezone,
  disabled,
  onCloseAutoFocus,
}: {
  when: When
  onChange: (when: When) => void
  minutes: number | null
  date: string
  isToday: boolean
  timezone: string
  disabled: boolean
  onCloseAutoFocus: (event: Event) => void
}) {
  const [open, setOpen] = useState(false)
  const clockStart = "startedAt" in when ? when.startedAt : null
  const start = computeStartedAt(when, minutes ?? 0, date, timezone)
  const label =
    // Another day has no "now" to count back from: say nothing rather than a time nobody gave.
    !isToday && clockStart === null
      ? "Set start"
      : minutes !== null
        ? `${formatClock(start, timezone)}–${formatClock(start + minutes * 60_000, timezone)}`
        : `${clockStart ? "from" : "until"} ${formatClock(start, timezone)}`

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="quiet" size="xs" className="tabular-nums" disabled={disabled} aria-label={`Time of day: ${label}`}>
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-52 gap-0.5 p-1" align="start" onCloseAutoFocus={onCloseAutoFocus}>
        {isToday
          ? ENDED_PRESETS.map((preset) => (
              <Option
                key={preset.minutesAgo}
                selected={"minutesAgo" in when && when.minutesAgo === preset.minutesAgo}
                check
                onClick={() => {
                  onChange({ minutesAgo: preset.minutesAgo })
                  setOpen(false)
                }}
              >
                {preset.label}
              </Option>
            ))
          : null}
        <label className="flex items-center justify-between gap-2 px-2 py-1 text-ui">
          Started at
          <Input
            type="time"
            inputSize="sm"
            className="w-auto tabular-nums"
            value={clockStart ?? ""}
            onChange={(e) => onChange(e.target.value ? { startedAt: e.target.value } : { minutesAgo: 0 })}
            onKeyDown={(e) => {
              if (e.key === "Enter") setOpen(false)
            }}
          />
        </label>
      </PopoverContent>
    </Popover>
  )
}
