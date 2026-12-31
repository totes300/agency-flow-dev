"use client"

import type { KeyboardEvent, ReactNode } from "react"
import { ChevronDownIcon, ChevronUpIcon, SearchIcon } from "lucide-react"
import type { MailFinder } from "@/components/mails/use-mail-finder"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { cn } from "@/lib/utils"

function saidOf({ total, isAtLeast, isListing, index, hasFailed }: MailFinder): string {
  if (hasFailed) return "Could not search"
  const all = `${total}${isAtLeast ? "+" : ""}`
  if (index >= 0) return `${index + 1} of ${all}`
  if (!isListing) return ""
  return total === 0 ? "Not found" : `${all} ${total === 1 && !isAtLeast ? "email" : "emails"}`
}

/** Finds words in emails and steps through the hits. It stays in sight while the emails scroll under it. `children`: what else can be done with them. */
export function FindBar({ finder, children }: { finder: MailFinder; children?: ReactNode }) {
  const isStepping = finder.picked !== null
  const said = saidOf(finder)

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault()
      finder.step(e.shiftKey ? -1 : 1)
    } else if (e.key === "Escape" && finder.typed !== "") {
      // The panel around it closes with the next one.
      e.preventDefault()
      e.stopPropagation()
      finder.clear()
    }
  }

  return (
    <div data-find-bar className="sticky top-0 z-10 -mx-3 mb-2 flex items-center gap-2 bg-background px-3 py-2.5">
      <InputGroup size="md" className="min-w-0 flex-1">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          inputSize="sm"
          autoComplete="off"
          enterKeyHint="search"
          aria-label="Find in these emails"
          placeholder="Find in these emails"
          value={finder.typed}
          onChange={(e) => finder.type(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <InputGroupAddon align="inline-end">
          <span aria-live="polite" className="text-xs font-normal whitespace-nowrap tabular-nums">{said}</span>
        </InputGroupAddon>
      </InputGroup>
      {isStepping ? (
        <div className="flex gap-0.5">
          <Button variant="quiet" size="icon-lg" className="@lg:size-6.5 @lg:rounded-md" aria-label="Previous email" onClick={() => finder.step(-1)}>
            <ChevronUpIcon className="size-3.5" />
          </Button>
          <Button variant="quiet" size="icon-lg" className="@lg:size-6.5 @lg:rounded-md" aria-label="Next email" onClick={() => finder.step(1)}>
            <ChevronDownIcon className="size-3.5" />
          </Button>
        </div>
      ) : null}
      {/* There is no room for both where it is narrow. */}
      <div className={cn("contents", isStepping && "@max-lg:hidden")}>{children}</div>
    </div>
  )
}
