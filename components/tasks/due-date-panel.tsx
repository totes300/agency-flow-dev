"use client"

import { addDays, nextFriday, nextMonday } from "date-fns"
import { ArrowRightIcon, CalendarIcon, ClockIcon, RepeatIcon } from "lucide-react"

import { DatePanel, type DatePreset } from "@/components/date-panel"
import { formatDateToYMD } from "@/lib/format"

const PRESETS: DatePreset[] = [
  { label: "Today", icon: ClockIcon, getDate: (d) => d },
  { label: "Tomorrow", icon: ArrowRightIcon, getDate: (d) => addDays(d, 1) },
  { label: "In 3 days", icon: CalendarIcon, getDate: (d) => addDays(d, 3) },
  { label: "This Friday", icon: CalendarIcon, getDate: (d) => nextFriday(d) },
  { label: "Next Monday", icon: RepeatIcon, getDate: (d) => nextMonday(d) },
  { label: "Next Friday", icon: RepeatIcon, getDate: (d) => nextFriday(addDays(d, 7)) },
  { label: "In 2 weeks", icon: CalendarIcon, getDate: (d) => addDays(d, 14) },
]

/** The due and start date picker body, shown by the shared `PropertyMenu`. */
export function DueDatePanel({
  dueDate,
  onSelect,
}: {
  dueDate: string | null // YYYY-MM-DD
  onSelect: (date: string | null) => void
}) {
  return (
    <DatePanel
      value={dueDate}
      onSelect={onSelect}
      onClear={() => onSelect(null)}
      presets={PRESETS}
      today={formatDateToYMD(new Date())}
    />
  )
}
