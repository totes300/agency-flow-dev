"use client"

import { useEffect, useId, useRef } from "react"
import { PlusIcon, XIcon } from "lucide-react"
import { CONDITIONS_MAX, REQUEST_PREFIX, type Condition, type Conditions } from "@/convex/workflows/model"
import { useEditorContext } from "@/components/workflows/editor-context"
import { MultiPicker } from "@/components/workflows/fields/multi-picker"
import { NumberField } from "@/components/workflows/fields/number-field"
import { choiceOptions } from "@/components/workflows/fields/options"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Segmented, SegmentedItem } from "@/components/ui/segmented"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { conditionFields, fieldOf, placeOf, withWay, type ConditionField } from "@/lib/workflows/conditions"

type Change = (conditions: Conditions, typing?: string) => void

/** A list of conditions, all or any of them. */
export function ConditionsField({ value, onChange, where }: { value: Conditions; onChange: Change; where: "trigger" | "step" }) {
  const { join, items } = value
  const { names } = useEditorContext()
  const fields = conditionFields(names.kind, where)
  const list = useRef<HTMLUListElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const added = useRef(false)
  const removed = useRef(false)
  // The remove button of the last one goes with it; of any other, the next one's takes its place.
  useEffect(() => {
    if (removed.current && document.activeElement === document.body) addButton.current?.focus()
    removed.current = false
  }, [items.length])
  const add = (field: ConditionField) => {
    added.current = true
    onChange({ join, items: [...items, field.ways[0].start] })
  }
  const remove = (at: number) => {
    removed.current = true
    onChange({ join, items: items.filter((_, i) => i !== at) })
  }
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
        <ul ref={list} className="flex flex-col gap-2">
          {items.map((item, i) => {
            // One from before another trigger stays to be seen, and taken out.
            const own = fields.find(({ id }) => id === placeOf(item).field)
            const field = own ?? fieldOf(item)
            return (
              <li key={i} className="flex flex-col gap-1.5 rounded-lg bg-muted-subtle p-2">
                <div className="flex items-center gap-1.5">
                  <Select value={placeOf(item).field} onValueChange={(id) => replace(i, fields.find((other) => other.id === id)!.ways[0].start)}>
                    <SelectTrigger aria-label="What to look at" className="min-w-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(own ? fields : [field, ...fields]).map(({ id, label }) => (
                        <SelectItem key={id} value={id}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button variant="quiet" size="icon-sm" aria-label={`Remove the condition on ${field.label.toLowerCase()}`} onClick={() => remove(i)}>
                    <XIcon />
                  </Button>
                </div>
                <Comparison condition={item} field={field} onChange={(next, typing) => replace(i, next, typing)} />
              </li>
            )
          })}
        </ul>
      ) : null}
      {items.length < CONDITIONS_MAX ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={addButton} variant="quiet" size="sm" className="self-start">
              <PlusIcon data-icon="inline-start" />
              Add a condition
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            onCloseAutoFocus={(event) => {
              if (!added.current) return
              added.current = false
              event.preventDefault()
              list.current?.querySelector<HTMLElement>("li:last-child [role=combobox]")?.focus()
            }}
          >
            {fields.map((field) => (
              <DropdownMenuItem key={field.id} onSelect={() => add(field)}>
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
function Comparison({ condition, field: { label, ways }, onChange }: { condition: Condition; field: ConditionField; onChange: (condition: Condition, typing?: string) => void }) {
  const value = <ConditionValue label={label} condition={condition} onChange={onChange} />
  if (condition.kind === "unchanged") return null
  if (condition.kind === "request") return <RequestComparison condition={condition} ways={ways} onChange={onChange} />
  return (
    <div className="flex flex-col gap-1.5">
      {ways.length > 1 ? <WaySelect condition={condition} ways={ways} onChange={onChange} /> : null}
      {value}
    </div>
  )
}

function WaySelect({ condition, ways, onChange }: { condition: Condition; ways: ConditionField["ways"]; onChange: (condition: Condition) => void }) {
  return (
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
  )
}

/** One field of an incoming request: one the last request had, or any other by its name. */
function RequestComparison({ condition, ways, onChange }: { condition: Extract<Condition, { kind: "request" }>; ways: ConditionField["ways"]; onChange: (condition: Condition, typing?: string) => void }) {
  const listId = useId()
  const { request } = useEditorContext()
  return (
    <div className="flex flex-col gap-1.5">
      <Input
        aria-label="Name of the field"
        placeholder="For example customer.name"
        list={listId}
        autoCapitalize="none"
        spellCheck={false}
        value={condition.field.slice(REQUEST_PREFIX.length)}
        onChange={(event) => onChange({ ...condition, field: event.target.value && REQUEST_PREFIX + event.target.value.replace(/\s/g, "") }, "field")}
      />
      <datalist id={listId}>
        {request?.sample?.map(({ key }) => (
          <option key={key} value={key.slice(REQUEST_PREFIX.length)} />
        ))}
      </datalist>
      <WaySelect condition={condition} ways={ways} onChange={onChange} />
      {condition.op === "filled" ? null : (
        <Input aria-label="Value" placeholder="This value" value={condition.value} onChange={(event) => onChange({ ...condition, value: event.target.value }, "value")} />
      )}
    </div>
  )
}

function ConditionValue({ label, condition, onChange }: { label: string; condition: Condition; onChange: (condition: Condition, typing?: string) => void }) {
  const { refs } = useEditorContext()
  switch (condition.kind) {
    case "choice":
      return (
        <MultiPicker
          label={label}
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
    case "request":
    case "unchanged":
      return null
  }
}
