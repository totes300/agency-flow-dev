"use client"

import { useId } from "react"
import { ConditionsField } from "@/components/workflows/fields/conditions-field"
import { NumberField } from "@/components/workflows/fields/number-field"
import { SwitchField } from "@/components/workflows/fields/switch-field"
import { KindIcon } from "@/components/workflows/kind-icon"
import { PanelBody, PanelHeader } from "@/components/workflows/panel/panel"
import { triggerKind } from "@/components/workflows/triggers/catalog"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { Repeat, Trigger } from "@/convex/workflows/model"

type Change = (trigger: Trigger, typing?: string) => void

export function TriggerForm({ readOnly, trigger, onChange, onPickOther, onClose }: { readOnly: boolean; trigger: Trigger; onChange: Change; onPickOther: () => void; onClose: () => void }) {
  const kind = triggerKind(trigger.type)
  return (
    <>
      <PanelHeader icon={<KindIcon kind={kind} />} title={kind.label} description={kind.when} onClose={onClose} />
      <PanelBody inert={readOnly}>
        {kind.Form ? <kind.Form trigger={trigger} onChange={onChange} /> : null}
        <section className="flex flex-col gap-2" aria-label="Only for">
          <h3 className="text-sm font-medium">Only for</h3>
          {trigger.scope.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">Every task. Add a condition to keep it to one client, project or person.</p>
          ) : null}
          <ConditionsField where="trigger" value={trigger.scope} onChange={(scope, typing) => onChange({ ...trigger, scope }, typing)} />
        </section>
        <SwitchField
          label="Sub-tasks too"
          description="Off: only main tasks count, so nobody hears about every small part."
          checked={trigger.subtasks}
          onChange={(subtasks) => onChange({ ...trigger, subtasks })}
        />
        {kind.repeats.length > 0 ? <RepeatField options={kind.repeats} value={trigger.repeat} onChange={(repeat, typing) => onChange({ ...trigger, repeat }, typing)} /> : null}
        <Button variant="outline" size="sm" className="self-start" onClick={onPickOther}>
          Change the trigger
        </Button>
      </PanelBody>
    </>
  )
}

const repeatOf = (mode: Repeat["mode"]): Repeat => (mode === "afterDays" ? { mode, days: 3 } : { mode })

function RepeatField({ options, value, onChange }: { options: readonly { mode: Repeat["mode"]; label: string }[]; value: Repeat; onChange: (repeat: Repeat, typing?: string) => void }) {
  const id = useId()
  return (
    <>
      <Field>
        <FieldLabel htmlFor={id}>For the same task</FieldLabel>
        <Select value={value.mode} onValueChange={(mode) => onChange(repeatOf(mode as Repeat["mode"]))}>
          <SelectTrigger id={id}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map(({ mode, label }) => (
              <SelectItem key={mode} value={mode}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>While one run is still open, a second one never starts.</FieldDescription>
      </Field>
      {value.mode === "afterDays" ? (
        <NumberField label="Again after this many days" min={1} value={value.days} onTyping="repeat" onChange={(days, typing) => onChange({ mode: "afterDays", days }, typing)} />
      ) : null}
    </>
  )
}
