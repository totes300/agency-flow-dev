"use client"

import type { ReactNode } from "react"
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react"
import { FindField } from "@/components/mails/find-field"
import type { MailFinder } from "@/components/mails/use-mail-finder"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

function saidOf({ total, isAtLeast, isListing, isRenewing, index, hasFailed }: MailFinder): string {
  if (hasFailed) return "Could not search"
  const all = `${total}${isAtLeast ? "+" : ""}`
  if (index >= 0) return `${index + 1} of ${all}`
  if (!isListing || isRenewing) return ""
  if (total === 0) return isAtLeast ? "None so far" : "Not found"
  return `${all} ${total === 1 && !isAtLeast ? "email" : "emails"}`
}

/** Finds words in emails and steps through the hits. It stays in sight while the emails scroll under it. `children`: what else can be done with them. */
export function FindBar({ finder, children }: { finder: MailFinder; children?: ReactNode }) {
  const { isStepping } = finder

  return (
    <div data-find-bar className="sticky top-0 z-10 -mx-3 mb-2 flex items-center gap-2 bg-background px-3 py-2.5">
      <FindField label="Find in these emails" value={finder.typed} onType={finder.type} onClear={finder.clear} onEnter={(isBack) => finder.step(isBack ? -1 : 1)} said={saidOf(finder)} />
      {isStepping ? (
        <div className="flex gap-0.5">
          <Button variant="quiet" size="icon-sm" className="@max-lg:size-10" aria-label="Previous email" onClick={() => finder.step(-1)}>
            <ChevronUpIcon />
          </Button>
          <Button variant="quiet" size="icon-sm" className="@max-lg:size-10" aria-label="Next email" onClick={() => finder.step(1)}>
            <ChevronDownIcon />
          </Button>
        </div>
      ) : null}
      {/* There is no room for both where it is narrow. */}
      <div className={cn("contents", isStepping && "@max-lg:hidden")}>{children}</div>
    </div>
  )
}

/** All the words one after the other, or rows again. */
export function ReadAllButton({ isFlat, onToggle }: { isFlat: boolean; onToggle: () => void }) {
  return (
    <Button variant="outline" aria-expanded={isFlat} className="text-ui @max-lg:h-10" onClick={onToggle}>
      {isFlat ? "Fold" : "Read all"}
    </Button>
  )
}
