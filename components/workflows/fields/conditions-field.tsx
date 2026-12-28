"use client"

import { PlusIcon, XIcon } from "lucide-react"
import { CONDITIONS_MAX, type Condition, type Conditions } from "@/convex/workflows/model"
import { useEditorContext } from "@/components/workflows/editor-context"
import { MultiPicker } from "@/components/workflows/fields/multi-picker"
import { NumberField } from "@/components/workflows/fields/number-field"
import { choiceOptions } from "@/components/workflows/fields/options"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Segmented, SegmentedItem } from "@/components/ui/segmented"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { CONDITION_FIELDS, fieldOf, placeOf, withWay } from "@/lib/workflows/conditions"

type Change = (conditions: Conditions, typing?: string) => void

/** A list of conditions, all or any of them. */
export function ConditionsField({ value, onChange, where }: { value: Conditions; onChange: Change; where: "trigger" | "step" }) {
  const { join, items } = value
  const fields = CONDITION_FIELDS.filter((field) => where === "step" || !field.onlyInSteps)
  const replace = (at: number, next: Condition, typing?: string) =>
    onChange({ join, items: items.map((item, i) => (i === at ? next : item)) }, typing && `condition ${at} ${typing}`)

  return (
    <div className="flex flex-col gap-2">
      {items.length > 1 ? (
        <Segmented size="sm" className="w-fit" aria-label="How they count" value={join} onValueChange={(next) => onChange({ join: next, items })}>
          <SegmentedItem value="all">All are true</SegmentedItem>
          <SegmentedItem value="any">Any is true</SegmentedItem>
        </Segmented>
      ) : null}
      {items.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {items.map((item, i) => (
            <li key={i} className="flex flex-col gap-1.5 rounded-lg bg-muted-subtle p-2">
              <div className="flex items-center gap-1.5">
                <Select value={placeOf(item).field} onValueChange={(id) => replace(i, fields.find((field) => field.id === id)!.ways[0].start)}>
                  <SelectTrigger aria-label="What to look at" className="min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {fields.map((field) => (
                      <SelectItem key={field.id} value={field.id}>
                        {field.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button variant="quiet" size="icon-sm" aria-label={`Remove the condition on ${fieldOf(item).label.toLowerCase()}`} onClick={() => onChange({ join, items: items.filter((_, at) => at !== i) })}>
                  <XIcon />
                </Button>
              </div>
              <Comparison condition={item} onChange={(next, typing) => replace(i, next, typing)} />
            </li>
          ))}
        </ul>
      ) : null}
      {items.length < CONDITIONS_MAX ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="quiet" size="sm" className="self-start">
              <PlusIcon data-icon="inline-start" />
              Add a condition
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {fields.map((field) => (
              <DropdownMenuItem key={field.id} onSelect={() => onChange({ join, items: [...items, field.ways[0].start] })}>
                {field.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}

/** “is one of these”: how the field compares, and with what. */
function Comparison({ condition, onChange }: { condition: Condition; onChange: (condition: Condition, typing?: string) => void }) {
  const { ways } = fieldOf(condition)
  const value = <ConditionValue condition={condition} onChange={onChange} />
  if (condition.kind === "unchanged") return null
  return (
    <div className="flex flex-col gap-1.5">
      {ways.length > 1 ? (
        <Select value={placeOf(condition).way} onValueChange={(way) => onChange(withWay(condition, way))}>
          <SelectTrigger aria-label="How it compares">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ways.map((way) => (
              <SelectItem key={way.id} value={way.id}>
                {way.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {value}
    </div>
  )
}

function ConditionValue({ condition, onChange }: { condition: Condition; onChange: (condition: Condition, typing?: string) => void }) {
  const { refs } = useEditorContext()
  switch (condition.kind) {
    case "choice":
      return (
        <MultiPicker
          label={fieldOf(condition).label}
          placeholder="Choose…"
          groups={choiceOptions(condition.field, refs)}
          values={condition.values}
          onChange={(values) => onChange({ ...condition, values })}
        />
      )
    case "title":
      return (
        <Input
          aria-label="Words in the title"
          placeholder="Contains these words"
          value={condition.contains}
          onChange={(event) => onChange({ ...condition, contains: event.target.value }, "words")}
        />
      )
    case "daysLate":
    case "dueWithin":
      return <NumberField label="Days" hideLabel min={0} value={condition.days} onTyping="days" onChange={(days, typing) => onChange({ ...condition, days }, typing)} />
    case "filled":
    case "unchanged":
      return null
  }
}
