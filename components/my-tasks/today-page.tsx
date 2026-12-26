import type { ReactNode } from "react"

/** What the page scrolls in: the notes measure their height by it. */
export const TODAY_SCROLLER_CLASS = "[container-type:size] min-h-0 min-w-0 flex-1 overflow-auto"

/** The notes' white page: it stays in view while the list scrolls. */
export const NOTES_PAGE_CLASS = "sticky top-3 -mt-5 h-[calc(100cqh-2rem)] w-[clamp(20rem,38cqi,28.75rem)] self-start rounded-xl"

/** The list and the notes are one pair in the middle of the screen, not one at each edge. */
export function TodayPage({ notes, children }: { notes?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex justify-center gap-[clamp(1.5rem,3.6cqi,3.25rem)] px-7 pt-8 max-md:px-4 max-md:pt-4">
      <div className="max-w-160 min-w-0 flex-1 pb-24">{children}</div>
      {notes}
    </div>
  )
}
