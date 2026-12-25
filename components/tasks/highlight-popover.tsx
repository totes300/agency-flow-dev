"use client"

import { useState } from "react"
import { useTiptap } from "@tiptap/react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ToolbarButton } from "@/components/toolbar-button"
import { Button } from "@/components/ui/button"
import { HighlighterIcon, XIcon } from "lucide-react"
import { cn } from "@/lib/utils"

const HIGHLIGHT_COLORS = [
  { name: "Yellow", color: "#fef08a" },
  { name: "Green", color: "#bbf7d0" },
  { name: "Blue", color: "#bfdbfe" },
  { name: "Purple", color: "#e9d5ff" },
  { name: "Pink", color: "#fbcfe8" },
  { name: "Orange", color: "#fed7aa" },
  { name: "Red", color: "#fecaca" },
  { name: "Cyan", color: "#a5f3fc" },
] as const

export function HighlightPopover() {
  const { editor } = useTiptap()
  const [open, setOpen] = useState(false)

  const isActive = editor.isActive("highlight")
  const currentColor = editor.getAttributes("highlight").color as string | undefined

  function applyHighlight(color: string) {
    editor.chain().focus().toggleHighlight({ color }).run()
    setOpen(false)
  }

  function removeHighlight() {
    editor.chain().focus().unsetHighlight().run()
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ToolbarButton
          active={isActive}
          onClick={() => {}}
          aria-label="Highlight"
          style={
            isActive && currentColor
              ? { borderBottom: `2px solid ${currentColor}` }
              : undefined
          }
        >
          <HighlighterIcon className="size-3.5" />
        </ToolbarButton>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto p-2"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <div className="flex items-center gap-1">
          {HIGHLIGHT_COLORS.map(({ name, color }) => (
            <button
              key={name}
              type="button"
              title={name}
              onClick={() => applyHighlight(color)}
              className={cn(
                "size-6 rounded-md border transition hover:scale-110 focus-ring",
                currentColor === color
                  ? "border-foreground"
                  : "border-transparent",
              )}
              style={{ backgroundColor: color }}
            />
          ))}
          {isActive && (
            <>
              <div className="mx-0.5 h-4 w-px bg-border-subtle" />
              <Button
                type="button"
                title="Remove highlight"
                aria-label="Remove highlight"
                onClick={removeHighlight}
                variant="quiet-destructive"
                size="icon-xs"
              >
                <XIcon />
              </Button>
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
