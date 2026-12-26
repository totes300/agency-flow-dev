"use client"

import { useState, useRef, useEffect } from "react"
import { useTiptap } from "@tiptap/react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ToolbarButton } from "@/components/toolbar-button"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { LinkIcon, CheckIcon, XIcon } from "lucide-react"

export function LinkPopover() {
  const { editor } = useTiptap()
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)

  const isActive = editor.isActive("link")

  useEffect(() => {
    if (open && inputRef.current) {
      const attrs = editor.getAttributes("link")
      setUrl(attrs.href ?? "")
      setTimeout(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      }, 0)
    }
  }, [open, editor])

  function handleApply() {
    const trimmed = url.trim()
    if (trimmed) {
      const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
      editor.chain().focus().setLink({ href }).run()
    }
    setOpen(false)
    setUrl("")
  }

  function handleRemove() {
    editor.chain().focus().unsetLink().run()
    setOpen(false)
    setUrl("")
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ToolbarButton
          active={isActive}
          onClick={() => {
            if (isActive && !open) setOpen(true)
          }}
          aria-label="Link"
        >
          <LinkIcon className="size-3.5" />
        </ToolbarButton>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-72 p-2"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <form
          onSubmit={(e) => { e.preventDefault(); handleApply() }}
          className="flex items-center gap-1.5"
        >
          <Input
            ref={inputRef}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com"
            aria-label="Link address"
            inputSize="sm"
            className="flex-1"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setOpen(false)
                editor.commands.focus()
              }
            }}
          />
          <Button type="submit" size="icon-sm" aria-label="Apply link">
            <CheckIcon />
          </Button>
          {isActive && (
            <Button
              type="button"
              onClick={handleRemove}
              aria-label="Remove link"
              variant="quiet-destructive"
              size="icon-sm"
            >
              <XIcon />
            </Button>
          )}
        </form>
      </PopoverContent>
    </Popover>
  )
}
