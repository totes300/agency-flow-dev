"use client"

import { useState, type ReactNode } from "react"
import { CheckIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Dot } from "@/components/ui/dot"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { hueColor, hueLabel, type HueName } from "@/lib/hues"

/**
 * Colour picker for statuses, labels and work categories: a trigger showing the
 * current colour and a popover grid of the choices. Picking closes it.
 *
 * In a dense row the trigger is a bare dot (or `children`, e.g. a status icon);
 * in a form pass `labelled` for a full field-height control with the name.
 */
export function ColorSwatchPicker<T extends HueName>({
  value,
  onChange,
  colors,
  children,
  labelled = false,
  id,
}: {
  value: T
  onChange: (color: T) => void
  colors: readonly T[]
  children?: ReactNode
  labelled?: boolean
  id?: string
}) {
  const [open, setOpen] = useState(false)
  const preview = children ?? <Dot hue={value} size="lg" />
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant={labelled ? "outline" : "ghost"}
          size={labelled ? "default" : "icon-sm"}
          className={labelled ? "justify-start font-normal" : undefined}
          aria-label={`Color: ${hueLabel(value)}`}
        >
          {preview}
          {labelled ? hueLabel(value) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <div role="group" aria-label="Colors" className="grid grid-cols-5 gap-1">
          {colors.map((color) => {
            const selected = color === value
            return (
              <Button
                key={color}
                type="button"
                variant="quiet"
                size="icon-sm"
                aria-pressed={selected}
                aria-label={hueLabel(color)}
                title={hueLabel(color)}
                onClick={() => {
                  onChange(color)
                  setOpen(false)
                }}
              >
                <span
                  className="flex size-3.5 items-center justify-center rounded-full"
                  style={{ backgroundColor: hueColor(color) }}
                >
                  {selected ? <CheckIcon className="text-background" strokeWidth={3} /> : null}
                </span>
              </Button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
