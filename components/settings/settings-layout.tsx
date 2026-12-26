"use client"

import type { ReactNode } from "react"
import { SettingsSection } from "@/components/settings/settings-section"
import { Field, FieldContent, FieldDescription, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Skeleton } from "@/components/ui/skeleton"
import { useLayoutPreferences } from "@/lib/hooks/use-layout-preferences"
import { LAYOUT_SETTINGS, type Layout, type LayoutKey, type LayoutSetting } from "@/lib/layout-options"
import { cn } from "@/lib/utils"

/** Settings → Layout: the signed-in user's own layout choices, saved as they are picked. */
export function SettingsLayout() {
  const { layout, ready, update } = useLayoutPreferences()

  return (
    <SettingsSection
      title="Layout"
      description="How the app is arranged for you. Your teammates keep their own layout."
    >
      {ready ? (
        (Object.keys(LAYOUT_SETTINGS) as LayoutKey[]).map((key) => (
          <LayoutChoice
            key={key}
            name={key}
            setting={LAYOUT_SETTINGS[key]}
            value={layout[key]}
            previews={PREVIEWS[key]}
            onChange={(value) => update({ [key]: value })}
          />
        ))
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-52 rounded-lg" />
          <Skeleton className="h-52 rounded-lg" />
        </div>
      )}
    </SettingsSection>
  )
}

function LayoutChoice<K extends LayoutKey>({
  name,
  setting,
  value,
  previews,
  onChange,
}: {
  name: K
  setting: LayoutSetting<K>
  value: Layout[K]
  previews: Record<Layout[K], ReactNode>
  onChange: (value: Layout[K]) => void
}) {
  return (
    <FieldSet>
      <FieldLegend variant="label">{setting.title}</FieldLegend>
      <FieldDescription>{setting.description}</FieldDescription>
      <RadioGroup
        value={value}
        onValueChange={(next) => onChange(next as Layout[K])}
        aria-label={setting.title}
        className="grid gap-3 sm:grid-cols-2"
      >
        {setting.options.map((option) => {
          const id = `layout-${name}-${option.value}`
          return (
            <FieldLabel key={option.value} htmlFor={id} className="cursor-pointer">
              <Field>
                <div aria-hidden className="h-28 overflow-hidden rounded-md border border-border bg-card p-3">
                  {previews[option.value]}
                </div>
                <div className="flex items-start gap-2">
                  <FieldContent>
                    <FieldTitle>{option.label}</FieldTitle>
                    <FieldDescription>{option.description}</FieldDescription>
                  </FieldContent>
                  <RadioGroupItem value={option.value} id={id} />
                </div>
              </Field>
            </FieldLabel>
          )
        })}
      </RadioGroup>
    </FieldSet>
  )
}

/** A sketch per option; a new layout choice adds its own here. */
const PREVIEWS: { readonly [K in LayoutKey]: Record<Layout[K], ReactNode> } = {
  taskProperties: {
    inline: (
      <div className="flex flex-col gap-2.5">
        <Bar className="h-2.5 w-3/5 bg-muted-foreground" />
        <div className="flex items-center gap-2">
          <span className="size-2 rounded-full border-2 border-muted-foreground" />
          <Bar className="w-10 bg-subtle-foreground" />
          <Bar className="w-7" />
          <Bar className="w-8" />
          <Bar className="w-12" />
        </div>
        <TextLines />
      </div>
    ),
    sidebar: (
      <div className="flex h-full gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-2.5">
          <Bar className="h-2.5 w-4/5 bg-muted-foreground" />
          <TextLines />
        </div>
        <div className="flex w-1/3 flex-col gap-2 border-l border-border pl-3">
          <Bar className="w-1/2" />
          <Bar className="w-4/5 bg-subtle-foreground" />
          <Bar className="w-1/2" />
          <Bar className="w-3/5 bg-subtle-foreground" />
          <Bar className="w-1/2" />
          <Bar className="w-4/5 bg-subtle-foreground" />
        </div>
      </div>
    ),
  },
}

function Bar({ className }: { className?: string }) {
  return <span className={cn("block h-1.5 rounded-full bg-border", className)} />
}

function TextLines() {
  return (
    <div className="mt-1 flex flex-col gap-2">
      <Bar className="w-full" />
      <Bar className="w-11/12" />
      <Bar className="w-2/3" />
    </div>
  )
}
