"use client"
import { useState } from "react"
import { useQuery, useMutation } from "convex/react"
import { useConvexAuth } from "convex/react"
import { useOrganization } from "@clerk/nextjs"
import { api } from "@/convex/_generated/api"
import { useTimerActions } from "@/lib/hooks/use-timer"
import { parseDuration, QUICK_DURATIONS } from "@/lib/duration"
import { formatDateToYMD, formatHoursShort, formatShortDate } from "@/lib/format"
import { Switch } from "@/components/ui/switch"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { CategoryBadge } from "@/components/category-badge"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { DatePanel, type DatePreset } from "@/components/date-panel"
import { addDays, previousFriday } from "date-fns"
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip"
import { UserAvatar } from "@/components/user-avatar"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { Option } from "@/components/ui/option"
import { Input } from "@/components/ui/input"
import {
  ClockIcon,
  AlignLeftIcon,
  ChevronDownIcon,
  PlayIcon,
  CalendarIcon,
  ArrowLeftIcon,
  DollarSignIcon,
  HashIcon,
} from "lucide-react"
import { toast } from "sonner"
import { toastError } from "@/lib/toast-helpers"
import {
  anchorStartedAt,
  tzWallToEpoch,
  getHMSInTimezone,
  getYMDInTimezone,
} from "@/lib/workday"
import { useOrgTimezone } from "@/lib/hooks/use-org-timezone"
import { cn } from "@/lib/utils"
import type { Id } from "@/convex/_generated/dataModel"

const DATE_PRESETS: DatePreset[] = [
  { label: "Today", icon: ClockIcon, getDate: (d) => d },
  { label: "Yesterday", icon: ArrowLeftIcon, getDate: (d) => addDays(d, -1) },
  { label: "2 days ago", icon: ArrowLeftIcon, getDate: (d) => addDays(d, -2) },
  { label: "Last Friday", icon: ArrowLeftIcon, getDate: (d) => previousFriday(d) },
]

function formatDatePill(dateStr: string, timezone: string): string {
  // "Today" / "Yesterday" must compare against org-tz today, not browser
  // local — otherwise cross-tz users see the wrong relative label.
  const today = getYMDInTimezone(new Date(), timezone)
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today)
  const yesterday = m
    ? formatDateToYMD(addDays(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])), -1))
    : ""
  if (dateStr === today) return `Today, ${formatShortDate(dateStr)}`
  if (dateStr === yesterday) return `Yesterday, ${formatShortDate(dateStr)}`
  return formatShortDate(dateStr)
}

type StartedAtMode = "default" | "15m" | "30m" | "1h" | "custom"

const STARTED_AT_PRESETS: { value: StartedAtMode; label: string }[] = [
  { value: "default", label: "Just now" },
  { value: "15m", label: "15 minutes ago" },
  { value: "30m", label: "30 minutes ago" },
  { value: "1h", label: "1 hour ago" },
  { value: "custom", label: "Pick a time…" },
]

function offsetMsForMode(mode: StartedAtMode): number {
  switch (mode) {
    case "default": return 0
    case "15m":     return 15 * 60_000
    case "30m":     return 30 * 60_000
    case "1h":      return 60 * 60_000
    case "custom":  return 0
  }
}

/** Combine a YYYY-MM-DD date string with HH:MM in the org timezone,
 *  returning an epoch ms. The HH:MM the user types is interpreted as
 *  wall-clock in org tz so the resulting startedAt's date matches
 *  `dateStr` in org tz (server invariant). */
function combineDateAndTime(
  dateStr: string,
  timeStr: string,
  timezone: string,
): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(timeStr)
  if (!m) return null
  const [yy, mm, dd] = dateStr.split("-").map(Number)
  return tzWallToEpoch(yy, mm, dd, Number(m[1]), Number(m[2]), 0, timezone)
}

function computeStartedAt(
  mode: StartedAtMode,
  durationMinutes: number,
  selectedDate: string,
  customTime: string,
  timezone: string,
): number {
  if (mode === "custom") {
    const fromCustom = combineDateAndTime(selectedDate, customTime, timezone)
    if (fromCustom !== null) return fromCustom
  }
  return anchorStartedAt(selectedDate, durationMinutes, timezone) - offsetMsForMode(mode)
}

function formatTimeHHMM(ms: number, timezone: string): string {
  const { hour, minute } = getHMSInTimezone(ms, timezone)
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
}

/**
 * Shared time-logging form used by both the upper-right "Measure time"
 * popover and the task drawer's Time tab. Single source of truth — change
 * here and both surfaces stay in sync.
 *
 * The form does NOT render the time-entries list; consumers compose that
 * themselves (popover does collapsible inline, Time tab does its own
 * filter bar + table).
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
  /**
   * "popover" (default) — section divider lines between user / form / footer,
   *   meant to sit inside an elevated popover surface.
   * "embedded" — no section dividers, meant to sit directly on a page.
   */
  variant?: "popover" | "embedded"
  /** Called after a successful save. Form already resets internally. */
  onSaved?: () => void
  /** Called after the play button successfully starts the timer. */
  onStartTimer?: () => void
}) {
  const framed = variant === "popover"
  const { isAuthenticated } = useConvexAuth()
  const { membership } = useOrganization()
  const { startTimer } = useTimerActions()
  const createEntry = useMutation(api.timeEntries.create)
  const currentUser = useQuery(api.users.current, isAuthenticated ? {} : "skip")
  const { timezone, isReady: timezoneReady } = useOrgTimezone()

  const isAdmin = membership?.role === "org:admin"

  const [durationStr, setDurationStr] = useState("")
  const [note, setNote] = useState("")
  const [billable, setBillable] = useState(isBillable)
  // Explicit billing-category override. Undefined = let the server resolve via
  // the member-default chain; the select still shows the resolved pre-fill.
  const [categoryId, setCategoryId] = useState<Id<"workCategories"> | undefined>()
  const [saving, setSaving] = useState(false)
  // selectedDate is derived: explicit user pick wins, otherwise org-tz today.
  // Computing during render keeps it correct across midnight rollover and
  // org-tz changes without a sync effect.
  const [userPickedDate, setUserPickedDate] = useState<string | null>(null)
  const orgToday = getYMDInTimezone(new Date(), timezone)
  const selectedDate = userPickedDate ?? orgToday
  const [datePickerOpen, setDatePickerOpen] = useState(false)
  const [selectedUserId, setSelectedUserId] = useState<Id<"users"> | null>(null)
  const [userPickerOpen, setUserPickerOpen] = useState(false)
  const [startedAtMode, setStartedAtMode] = useState<StartedAtMode>("default")
  const [customTime, setCustomTime] = useState("") // "HH:MM"
  const [startedAtPickerOpen, setStartedAtPickerOpen] = useState(false)

  // Members load for any authenticated user — admins use the full list for the
  // on-behalf picker; everyone uses it to read the entry owner's default
  // billing category for the pre-fill below.
  const orgMembers = useQuery(
    api.orgMembers.listOrgMembers,
    isAuthenticated ? {} : "skip",
  )
  // includeArchived: the resolved chain may point at a since-archived
  // category (stale member default / old task category) — its badge must
  // still render. Options re-filter to active below.
  const categories = useQuery(
    api.workCategories.list,
    isAuthenticated ? { includeArchived: true } : "skip",
  )

  // Resolve selected user display info
  const effectiveUserId = selectedUserId ?? currentUser?._id
  const selectedMember = isAdmin && selectedUserId && orgMembers
    ? orgMembers.find((m) => m._id === selectedUserId)
    : null
  const displayName = selectedMember?.name ?? currentUser?.name ?? "You"

  // Billing-category pre-fill mirrors the full server chain: explicit pick ??
  // entry OWNER's default ?? task category. Only an explicit pick is sent;
  // the untouched form lets the server run the same chain.
  const taskCategoryId = useQuery(
    api.tasks.getWorkCategoryId,
    isAuthenticated ? { taskId } : "skip",
  )
  const ownerDefaultCategoryId = orgMembers?.find(
    (m) => m._id === effectiveUserId,
  )?.defaultWorkCategoryId
  const effectiveCategoryId =
    categoryId ?? ownerDefaultCategoryId ?? taskCategoryId ?? undefined
  const effectiveCategory = categories?.find(
    (c) => c._id === effectiveCategoryId,
  )
  // Muted hint (spec §6.2): visible when the shown pre-fill is the owner's
  // default and it diverges from the task's own category.
  const taskCategory = categories?.find((c) => c._id === taskCategoryId)
  const showDefaultDivergenceHint =
    !!ownerDefaultCategoryId &&
    effectiveCategoryId === ownerDefaultCategoryId &&
    !!taskCategory &&
    ownerDefaultCategoryId !== taskCategoryId
  const activeCategories = (categories ?? []).filter((c) => !c.archivedAt)

  // Derived: parsed duration drives validity, preview, and Save label
  const parsedMinutes = parseDuration(durationStr)
  const trimmed = durationStr.trim()
  const durationValid = parsedMinutes !== null && parsedMinutes > 0
  const canonicalForm = durationValid ? formatHoursShort(parsedMinutes) : ""
  const showPreview = trimmed.length > 0 && durationValid && canonicalForm.toLowerCase() !== trimmed.toLowerCase()
  const showError = trimmed.length > 0 && !durationValid

  const startedAtLabel = formatTimeHHMM(
    computeStartedAt(startedAtMode, parsedMinutes ?? 0, selectedDate, customTime, timezone),
    timezone,
  )

  function resetForm() {
    setDurationStr("")
    setNote("")
    setBillable(isBillable)
    setCategoryId(undefined)
    setSelectedUserId(null)
    setUserPickerOpen(false)
    setUserPickedDate(null)
    setDatePickerOpen(false)
    setStartedAtMode("default")
    setCustomTime("")
    setStartedAtPickerOpen(false)
  }

  async function handleSave() {
    if (saving || !durationValid || !timezoneReady) return
    setSaving(true)
    try {
      await createEntry({
        taskId,
        durationMinutes: parsedMinutes,
        // Recompute at submit so we send the value as of click, not last render.
        startedAt: computeStartedAt(startedAtMode, parsedMinutes, selectedDate, customTime, timezone),
        note: note.trim() || undefined,
        isBillable: billable,
        date: selectedDate,
        ...(isAdmin && selectedUserId ? { userId: selectedUserId } : {}),
        // Send only an EXPLICIT pick; otherwise the server resolves via the
        // owner's default → task category chain.
        ...(categoryId ? { workCategoryId: categoryId } : {}),
      })
      const forUser = selectedMember ? ` for ${selectedMember.name}` : ""
      toast.success(`${formatHoursShort(parsedMinutes)} logged${forUser}`)
      resetForm()
      onSaved?.()
    } catch (err) {
      toastError(err, "Failed to log time")
    } finally {
      setSaving(false)
    }
  }

  async function handlePlayClick() {
    try {
      await startTimer(taskId)
      onStartTimer?.()
    } catch (err) {
      toastError(err, "Failed to start timer")
    }
  }

  // Cmd/Ctrl+Enter from any field saves
  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault()
      void handleSave()
    }
  }

  return (
    <div onKeyDown={handleKeyDown} className="flex flex-col">
      {/* User selector (admin only, compact) */}
      {isAdmin && orgMembers ? (
        <div className={cn(framed && "border-b border-border-subtle")}>
          <Option
            onClick={() => setUserPickerOpen((prev) => !prev)}
            className={cn("rounded-none px-4 text-xs", framed ? "py-2" : "py-1.5")}
            aria-expanded={userPickerOpen}
          >
            <UserAvatar size="xs" name={displayName} />
            <span className="font-medium">{displayName}</span>
            <ChevronDownIcon className={cn("size-3 transition-transform", userPickerOpen && "rotate-180")} />
          </Option>
          {userPickerOpen && (
            <div className={cn("py-1", framed && "border-t border-border-subtle")}>
              {orgMembers.map((member) => {
                const isSelected = member._id === effectiveUserId
                return (
                  <Option
                    key={member._id}
                    onClick={() => {
                      setSelectedUserId(member._id === currentUser?._id ? null : member._id)
                      setUserPickerOpen(false)
                    }}
                    selected={isSelected}
                    check
                    className="px-4"
                  >
                    <UserAvatar size="xs" name={member.name} imageUrl={member.imageUrl} />
                    <span className="min-w-0 truncate">{member.name}</span>
                  </Option>
                )
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* Duration input + play button */}
      <div className={cn(
        "flex flex-col gap-1 px-4",
        framed ? "pt-3.5 pb-2.5 text-base" : "pt-1.5 pb-2 text-sm",
      )}>
        <div className="flex items-center gap-2">
          <Input
            type="text"
            value={durationStr}
            onChange={(e) => setDurationStr(e.target.value)}
            variant="ghost"
            inputSize="inherit"
            className="flex-1 tabular-nums tracking-tight"
            placeholder="0h 00m"
            aria-label="Duration"
            aria-invalid={showError ? true : undefined}
            autoFocus={autoFocus}
            autoComplete="off"
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                shape="pill"
                variant="quiet"
                size="icon-sm"
                onClick={handlePlayClick}
                aria-label="Start timer"
              >
                <PlayIcon fill="currentColor" strokeWidth={0} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Start timer instead</TooltipContent>
          </Tooltip>
        </div>
        {showPreview ? (
          <span className="tabular-nums text-xs text-muted-foreground">
            → {canonicalForm}
          </span>
        ) : showError ? (
          <span className="text-xs text-destructive">
            Try formats like 1h 30m, 90m, 1.5, or 1:30
          </span>
        ) : null}
      </div>

      {/* Quick presets — bigger hit targets, default-emphasized when selected */}
      <div className={cn("flex flex-wrap gap-1.5 px-4", framed ? "pb-2.5" : "pb-2")}>
        {QUICK_DURATIONS.map((btn) => {
          const isActive = trimmed === btn.label
          return (
            <Button
              key={btn.label}
              variant={isActive ? "default" : "outline"}
              size="sm"
              onClick={() => setDurationStr(btn.label)}
            >
              {btn.label}
            </Button>
          )
        })}
      </div>

      {/* Metadata rows: date, started at, note, billable */}
      <div className="flex flex-col px-2 pb-2">
        {/* Date — clickable popover with presets + calendar */}
        <Popover open={datePickerOpen} onOpenChange={setDatePickerOpen}>
          <PopoverTrigger asChild>
            {/* Disabled until org tz is loaded — picking a date with the
                fallback tz could let a save proceed for a YMD that's
                future in the real org tz once settings finally resolve. */}
            <Option
              disabled={!timezoneReady}
              className="gap-2.5 text-sm"
            >
              <CalendarIcon className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} />
              <span className="flex-1 text-left">{formatDatePill(selectedDate, timezone)}</span>
              <ChevronDownIcon
                className="size-3 text-muted-foreground"
                strokeWidth={2}
              />
            </Option>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <DatePanel
              value={selectedDate}
              onSelect={(date) => {
                setUserPickedDate(date)
                setDatePickerOpen(false)
              }}
              presets={DATE_PRESETS}
              today={orgToday}
              disableFuture
            />
          </PopoverContent>
        </Popover>

        {/* Started at — chip with quick presets + free-form picker */}
        <Popover open={startedAtPickerOpen} onOpenChange={setStartedAtPickerOpen}>
          <PopoverTrigger asChild>
            <Option
              className="gap-2.5 text-sm"
            >
              <ClockIcon
                className="size-3.5 shrink-0 text-muted-foreground"
                strokeWidth={1.5}
              />
              <span className="flex-1 text-left">
                Started at <span className="tabular-nums">{startedAtLabel}</span>
              </span>
              <ChevronDownIcon
                className="size-3 text-muted-foreground"
                strokeWidth={2}
              />
            </Option>
          </PopoverTrigger>
          <PopoverContent className="w-55 p-1" align="start">
            {STARTED_AT_PRESETS.map((preset) => {
              const isActive = startedAtMode === preset.value
              return (
                <Option
                  key={preset.value}
                  onClick={() => {
                    setStartedAtMode(preset.value)
                    if (preset.value !== "custom") {
                      setStartedAtPickerOpen(false)
                    }
                  }}
                  selected={isActive}
                  check
                >
                  {preset.label}
                </Option>
              )
            })}
            {startedAtMode === "custom" ? (
              <div className="mt-1 border-t border-border-subtle pt-2">
                <label className="block px-2 pb-1 text-xs font-medium text-muted-foreground">
                  Time on {formatDatePill(selectedDate, timezone)}
                </label>
                <Input
                  type="time"
                  value={customTime}
                  onChange={(e) => setCustomTime(e.target.value)}
                  inputSize="sm"
                  className="mx-2 mb-1 w-auto tabular-nums"
                  aria-label="Custom start time"
                  autoFocus
                />
              </div>
            ) : null}
          </PopoverContent>
        </Popover>

        {/* Note */}
        <div className="flex items-center gap-2.5 rounded-md px-2 py-1.5">
          <AlignLeftIcon className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} />
          <Input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            variant="ghost"
            className="flex-1"
            placeholder="Add a note"
            aria-label="Note"
          />
        </div>

        {/* Category — the entry's billing category (decides the rate).
            Shows the resolved chain: owner default ?? task category. An empty
            value means uncategorized task + no member default (the server
            rejects billable logging in that case with a clear error). */}
        <div className="flex items-center gap-2.5 rounded-md px-2 py-1.5">
          <HashIcon className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} />
          <Select
            value={effectiveCategoryId ?? ""}
            onValueChange={(v) =>
              setCategoryId(v ? (v as Id<"workCategories">) : undefined)
            }
          >
            <SelectTrigger
              size="sm"
              variant="ghost"
              className="flex-1"
              aria-label="Category"
            >
              <SelectValue placeholder="No category">
                {effectiveCategory ? (
                  <CategoryBadge
                    name={effectiveCategory.name}
                    color={effectiveCategory.color}
                  />
                ) : (
                  <span className="text-muted-foreground">No category</span>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {activeCategories.map((c) => (
                  <SelectItem key={c._id} value={c._id}>
                    <CategoryBadge name={c.name} color={c.color} />
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        {showDefaultDivergenceHint && taskCategory && (
          <p className="pl-8 pr-2 text-2xs leading-4 text-muted-foreground">
            Your default · task is {taskCategory.name}
          </p>
        )}

        {/* Billable — full row clickable, mirrors Date row structure: icon + label + control */}
        {isBillable ? (
          <label className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-muted-subtle">
            <DollarSignIcon
              className={cn(
                "size-3.5 shrink-0 transition-colors",
                billable ? "text-foreground" : "text-muted-foreground",
              )}
              strokeWidth={1.5}
            />
            <span className={cn(
              "flex-1 text-sm transition-colors",
              billable ? "text-foreground" : "text-muted-foreground",
            )}>
              {billable ? "Billable" : "Non-billable"}
            </span>
            <Switch checked={billable} onCheckedChange={setBillable} />
          </label>
        ) : null}
      </div>

      {/* Footer: helper text + dynamic Save */}
      <div className={cn(
        "flex items-center justify-between gap-3 px-4",
        framed ? "border-t border-border-subtle py-2.5" : "py-1.5",
      )}>
        <span className="text-xs text-muted-foreground">
          {durationValid ? (
            <>
              Press <KbdGroup><Kbd>⌘</Kbd><Kbd>↵</Kbd></KbdGroup> to save
            </>
          ) : (
            "Enter a duration to save"
          )}
        </span>
        <Button
          onClick={handleSave}
          disabled={saving || !durationValid || !timezoneReady}
        >
          {durationValid ? `Save ${canonicalForm}` : "Save"}
        </Button>
      </div>
    </div>
  )
}
