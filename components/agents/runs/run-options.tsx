"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"
import { restoreFocus } from "./run-focus"

/**
 * The answers an agent offers, under its question. `onAnswer` posts the text as
 * a reply in the thread of the question. After one click all are off, until the
 * run goes on and they leave; a failed post gives them back.
 */
export function RunOptions({ options, onAnswer, className }: { options: string[]; onAnswer: (text: string) => Promise<unknown>; className?: string }) {
  const [sent, setSent] = useState(false)
  if (options.length === 0) return null
  async function answer(text: string, button: HTMLElement) {
    setSent(true)
    try {
      await onAnswer(text)
    } catch (err) {
      toastError(err, "Failed to send the answer")
      setSent(false)
      restoreFocus(() => button)
    }
  }
  return (
    <div role="group" aria-label="Answers" className={cn("flex flex-wrap gap-1.5", className)}>
      {options.map((option, i) => (
        <Button key={i} type="button" variant="outline" size="sm" disabled={sent} onClick={(e) => void answer(option, e.currentTarget)} className="h-auto min-h-7 max-w-full wrap-anywhere whitespace-normal">
          {option}
        </Button>
      ))}
    </div>
  )
}

/** An answer as the comment editors store it. */
export function answerContent(text: string) {
  return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] }
}
