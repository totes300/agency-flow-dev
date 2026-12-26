import { Skeleton } from "@/components/ui/skeleton"
import { CARD_HEIGHT, CARDS_TOP, HEADER_HEIGHT, RAIL_WIDTH } from "./measures"

const DAYS = Array.from({ length: 10 }, (_, day) => day)
/** [first day, days] of the cards of each person. */
const PEOPLE = [
  [[0, 2], [4, 1]],
  [[1, 3]],
  [[0, 1], [3, 2], [7, 2]],
  [[2, 2], [5, 3]],
  [[0, 4]],
]

/** The board while the plan loads, in its own measures. */
export function BoardSkeleton() {
  return (
    <div aria-hidden className="min-h-0 min-w-0 flex-1 overflow-hidden">
      <div className="flex items-center" style={{ height: HEADER_HEIGHT, paddingLeft: RAIL_WIDTH }}>
        {DAYS.map((day) => (
          <span key={day} className="flex-1 px-2">
            <Skeleton className="h-3 w-10" />
          </span>
        ))}
      </div>
      {PEOPLE.map((cards, person) => (
        <div key={person} className="flex border-b border-border">
          <div className="flex shrink-0 items-start gap-2.25 py-2.25 pr-2 pl-4" style={{ width: RAIL_WIDTH }}>
            <Skeleton className="size-6 rounded-full" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3 w-24" />
            </div>
          </div>
          <div className="relative flex-1" style={{ height: CARDS_TOP + CARD_HEIGHT + 24 }}>
            {cards.map(([start, length]) => (
              <Skeleton
                key={start}
                className="absolute rounded-md"
                style={{
                  left: `${(start / DAYS.length) * 100}%`,
                  width: `calc(${(length / DAYS.length) * 100}% - 6px)`,
                  top: CARDS_TOP,
                  height: CARD_HEIGHT,
                }}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
