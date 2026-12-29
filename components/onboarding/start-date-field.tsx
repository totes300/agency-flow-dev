"use client"

import { useState } from "react"
import { CalendarNavIcon } from "@/components/icons/nav-icons"
import { fieldId, type OnboardingFormState } from "@/components/onboarding/use-onboarding-form"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { FloatingFieldButton, FloatingFieldMessage } from "@/components/ui/floating-field"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { todayInTimezone } from "@/lib/date-buckets"
import { formatDateToYMD, formatShortDate, formatTimestampDate, parseYMDToLocalDate } from "@/lib/format"

/** The first of this month and of the next one: a retainer nearly always starts on one of them. */
function firstDays(today: string): string[] {
  const [year, month] = today.split("-").map(Number)
  return [0, 1].map((ahead) => formatDateToYMD(new Date(year, month - 1 + ahead, 1)))
}

export function StartDateField({ fields: { form, errors, edit, around } }: { fields: OnboardingFormState }) {
  const [open, setOpen] = useState(false)
  const id = fieldId("startDate")
  const today = todayInTimezone(form.timezone)
  const selected = parseYMDToLocalDate(form.startDate)

  function choose(startDate: string) {
    edit((current) => ({ ...current, startDate }), ["startDate"])
    setOpen(false)
  }

  return (
    <div {...around("startDate")} className="min-w-0">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <FloatingFieldButton
            id={id}
            label="Start date"
            valueKey={form.startDate}
            icon={<CalendarNavIcon />}
            error={errors.startDate}
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
              event.preventDefault()
              setOpen(true)
            }}
          >
            <span className="truncate">
              {selected ? formatTimestampDate(selected.getTime()) : <span className="text-subtle-foreground">Pick a date</span>}
            </span>
          </FloatingFieldButton>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={6}
          collisionPadding={8}
          aria-label="Start date"
          className="w-67 gap-0 rounded-xl p-3 shadow-lg"
          // The calendar puts the focus on the chosen day itself.
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          <Calendar
            mode="single"
            required
            autoFocus
            fixedWeeks={false}
            showOutsideDays={false}
            today={parseYMDToLocalDate(today)}
            defaultMonth={selected}
            selected={selected}
            onSelect={(date) => choose(formatDateToYMD(date))}
            className="w-full p-0"
          />
          <div className="mt-2 flex gap-1.5 border-t border-border-subtle pt-2.5">
            {firstDays(today).map((date) => (
              <Button key={date} type="button" variant="secondary" size="sm" className="flex-1 font-normal" onClick={() => choose(date)}>
                {formatShortDate(date)}
              </Button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
      <FloatingFieldMessage id={id} error={errors.startDate} />
    </div>
  )
}
