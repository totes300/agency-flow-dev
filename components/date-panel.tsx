"use client"

import type { LucideIcon } from "lucide-react"
import { XIcon } from "lucide-react"

import { Calendar } from "@/components/ui/calendar"
import { Option } from "@/components/ui/option"
import { formatDateToYMD, parseYMDToLocalDate } from "@/lib/format"

export type DatePreset = {
  label: string
  icon: LucideIcon
  getDate: (today: Date) => Date
}

/**
 * The body of a date popover: quick presets next to a month calendar. Dates are
 * YYYY-MM-DD strings. `today` is the caller's today (the workspace's day for
 * time entries), so presets, the highlight and `disableFuture` all agree.
 */
export function DatePanel({
  value,
  onSelect,
  presets,
  today,
  disableFuture = false,
  onClear,
}: {
  value: string | null
  onSelect: (date: string) => void
  presets: readonly DatePreset[]
  today: string
  disableFuture?: boolean
  /** Adds a "No date" choice. */
  onClear?: () => void
}) {
  const todayDate = parseYMDToLocalDate(today) ?? new Date()
  const selected = value ? parseYMDToLocalDate(value) ?? undefined : undefined
  return (
    <div className="flex">
      <div className="flex w-36 flex-col gap-0.5 border-r border-border-subtle p-2">
        {presets.map(({ label, icon: Icon, getDate }) => {
          const date = formatDateToYMD(getDate(todayDate))
          return (
            <Option key={label} selected={date === value} onClick={() => onSelect(date)}>
              <Icon />
              {label}
            </Option>
          )
        })}
        {onClear ? (
          <Option onClick={onClear} className="mt-auto">
            <XIcon />
            No date
          </Option>
        ) : null}
      </div>
      <Calendar
        mode="single"
        today={todayDate}
        defaultMonth={selected ?? todayDate}
        selected={selected}
        onSelect={(date) => { if (date) onSelect(formatDateToYMD(date)) }}
        disabled={disableFuture ? { after: todayDate } : undefined}
        // Picking the chosen day again keeps it; "No date" is the way to clear.
        required
      />
    </div>
  )
}
