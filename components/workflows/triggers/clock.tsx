"use client"

import { useId, useRef } from "react"
import { AlarmClockIcon } from "lucide-react"
import { NumberField } from "@/components/workflows/fields/number-field"
import type { TriggerFormProps, TriggerKind, TriggerOf } from "@/components/workflows/kinds"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Segmented, SegmentedItem } from "@/components/ui/segmented"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { formatClockTime, formatWeekday } from "@/lib/format"
import { useOrgTimezone } from "@/lib/hooks/use-org-timezone"
import { joinWords } from "@/lib/workflows/conditions"
import type { Condition } from "@/convex/workflows/model"

/** Monday first; 0 is Sunday. */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0]
/** January 1, 2023 was a Sunday. */
const weekdayName = (day: number, style?: "short") => formatWeekday(`2023-01-0${day + 1}`, style)
const hourName = (hour: number) => formatClockTime(new Date(2023, 0, 1, hour).getTime())
const HOURS = Array.from({ length: 24 }, (_, hour) => hour)

const HAS_DONE_TASKS: Condition = { kind: "filled", field: "doneTasks", filled: true }

function clockWords({ every, weekdays, monthDay, hour, each }: TriggerOf<"clock">): string {
  const days = joinWords(WEEKDAYS.filter((day) => weekdays.includes(day)).map((day) => weekdayName(day)), "and")
  const on = every === "week" ? `Every ${days || "…"}` : `On day ${monthDay} of every month`
  return `${on} at ${hourName(hour)}${each === "client" ? ", for each client" : ""}`
}

export const clock: TriggerKind<"clock"> = {
  group: "Time",
  tone: "info",
  label: "At a set time",
  hint: "Every week or month, once or for each client",
  icon: AlarmClockIcon,
  when: "Runs by itself, in the workspace’s time zone",
  start: () => ({ type: "clock", every: "week", weekdays: [1], monthDay: 1, hour: 9, each: "once", repeat: { mode: "every" } }),
  summary: clockWords,
  repeats: [],
  Form: ClockForm,
}

function ClockForm({ trigger, onChange }: TriggerFormProps<"clock">) {
  const id = useId()
  const each = useRef<HTMLButtonElement>(null)
  const { timezone, isReady } = useOrgTimezone()
  const hasCondition = trigger.scope.items.some((item) => item.kind === "filled" && item.field === "doneTasks")
  const leaveOutQuiet = () => {
    // The button goes away with this.
    each.current?.focus()
    onChange({ ...trigger, scope: { ...trigger.scope, items: [...trigger.scope.items, HAS_DONE_TASKS] } })
  }
  return (
    <>
      <Segmented aria-label="How often" value={trigger.every} onValueChange={(every) => onChange({ ...trigger, every })}>
        <SegmentedItem value="week">Every week</SegmentedItem>
        <SegmentedItem value="month">Every month</SegmentedItem>
      </Segmented>
      {trigger.every === "week" ? (
        <Field>
          <FieldLabel id={`${id}-days`}>On these days</FieldLabel>
          <ToggleGroup
            type="multiple"
            variant="pill"
            size="sm"
            spacing={1}
            aria-labelledby={`${id}-days`}
            className="w-full flex-wrap"
            value={trigger.weekdays.map(String)}
            onValueChange={(days) => onChange({ ...trigger, weekdays: WEEKDAYS.filter((day) => days.includes(String(day))) })}
          >
            {WEEKDAYS.map((day) => (
              <ToggleGroupItem key={day} value={String(day)} aria-label={weekdayName(day)}>
                {weekdayName(day, "short")}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
      ) : (
        <NumberField
          label="Day of the month"
          description={trigger.monthDay > 28 ? "A shorter month uses its last day." : undefined}
          min={1}
          max={31}
          value={trigger.monthDay}
          onTyping="monthDay"
          onChange={(monthDay, typing) => onChange({ ...trigger, monthDay }, typing)}
        />
      )}
      <Field>
        <FieldLabel htmlFor={`${id}-hour`}>At</FieldLabel>
        <Select value={String(trigger.hour)} onValueChange={(hour) => onChange({ ...trigger, hour: Number(hour) })}>
          <SelectTrigger id={`${id}-hour`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {HOURS.map((hour) => (
              <SelectItem key={hour} value={String(hour)}>
                {hourName(hour)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>In the workspace’s time zone{isReady ? ` (${timezone.replaceAll("_", " ")})` : ""}.</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-each`}>How many runs</FieldLabel>
        <Select value={trigger.each} onValueChange={(each) => onChange({ ...trigger, each: each === "client" ? "client" : "once" })}>
          <SelectTrigger ref={each} id={`${id}-each`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="once">One run</SelectItem>
            <SelectItem value="client">One run for each client</SelectItem>
          </SelectContent>
        </Select>
        {trigger.each === "client" ? <FieldDescription>Each client gets a run of its own, so texts can use its name and what was done for it.</FieldDescription> : null}
      </Field>
      {trigger.each === "client" && !hasCondition ? (
        <div className="flex flex-col items-start gap-2 rounded-lg bg-muted-subtle p-3 text-ui">
          <p>Clients you did nothing for get a run too. Leave out the quiet ones?</p>
          <Button variant="outline" size="sm" onClick={leaveOutQuiet}>
            Only clients with tasks done in the last 7 days
          </Button>
        </div>
      ) : null}
    </>
  )
}
