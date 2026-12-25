"use client"

import { useState } from "react"
import { useTiptap } from "@tiptap/react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Button } from "@/components/ui/button"
import { Option } from "@/components/ui/option"
import { ChevronDownIcon } from "lucide-react"

const HEADING_OPTIONS = [
  { level: 0, label: "Paragraph" },
  { level: 1, label: "Heading 1" },
  { level: 2, label: "Heading 2" },
  { level: 3, label: "Heading 3" },
] as const

export function HeadingPopover() {
  const { editor } = useTiptap()
  const [open, setOpen] = useState(false)

  let activeLevel = 0
  for (const { level } of HEADING_OPTIONS) {
    if (level > 0 && editor.isActive("heading", { level })) {
      activeLevel = level
      break
    }
  }

  const label = HEADING_OPTIONS.find((o) => o.level === activeLevel)?.label ?? "Paragraph"

  function applyHeading(level: number) {
    if (level === 0) {
      editor.chain().focus().setParagraph().run()
    } else {
      editor.chain().focus().toggleHeading({ level: level as 1 | 2 | 3 }).run()
    }
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="quiet"
          size="sm"
          className="gap-0.5 px-1.5 text-xs"
        >
          <span className="min-w-18">{label}</span>
          <ChevronDownIcon className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-40 p-1"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {HEADING_OPTIONS.map(({ level, label: optLabel }) => (
          <Option
            key={level}
            onClick={() => applyHeading(level)}
            selected={activeLevel === level} check
          >
            {optLabel}
          </Option>
        ))}
      </PopoverContent>
    </Popover>
  )
}
