"use client"

import { CalendarIcon } from "lucide-react"
import { formatTimestampDate } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

type DatePickerProps = {
  value: Date | undefined
  onChange: (date: Date | undefined) => void
  placeholder?: string
  className?: string
  size?: "default" | "sm"
  id?: string
  disabled?: boolean
  "aria-invalid"?: boolean
}

export function DatePicker({
  value,
  onChange,
  placeholder = "Pick a date",
  className,
  size = "default",
  id,
  disabled,
  "aria-invalid": ariaInvalid,
}: DatePickerProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="field"
          size={size === "sm" ? "sm" : "lg"}
          data-placeholder={value ? undefined : ""}
          disabled={disabled}
          aria-invalid={ariaInvalid}
          className={cn("w-full justify-start", className)}
        >
          <CalendarIcon data-icon="inline-start" />
          {value ? formatTimestampDate(value.getTime()) : placeholder}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          defaultMonth={value}
          selected={value}
          onSelect={onChange}
        />
      </PopoverContent>
    </Popover>
  )
}
