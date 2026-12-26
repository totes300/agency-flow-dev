import type { TodayNews } from "@/components/my-tasks/today-model"
import { Dot } from "@/components/ui/dot"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { formatActivityTimestamp } from "@/lib/format"
import { cn } from "@/lib/utils"

/**
 * Something happened on the task since you last opened it: a dot and the
 * words (`lib/task-news.ts` writes them). Resting on it tells the last three
 * things without opening the task; pressing it opens the task, which clears
 * it. `narrow` and a phone leave the dot.
 */
export function TaskNews({ news, narrow, onOpen }: { news: TodayNews; narrow: boolean; onOpen: () => void }) {
  return (
    <HoverCard openDelay={220} closeDelay={80}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          aria-label={`New: ${news.headline}`}
          onClick={onOpen}
          className="relative z-1 flex h-7 min-w-1.5 shrink-8 cursor-default items-center gap-1.5 rounded-md text-xs text-muted-foreground transition-colors duration-150 hover:text-foreground focus-ring"
        >
          <Dot tone="destructive" size="sm" />
          <span className={cn("truncate max-md:hidden", narrow && "hidden")}>{news.headline}</span>
        </button>
      </HoverCardTrigger>
      <HoverCardContent align="start" className="flex w-75 flex-col gap-2 px-3.5 py-3">
        {news.events.map((event) => (
          <p key={event.id} className="text-ui">
            <span className="font-medium">{event.who}</span> {event.did}
            <span className="ml-1.5 text-xs text-muted-foreground">{formatActivityTimestamp(event.at)}</span>
            {event.detail ? <span className="line-clamp-2 text-muted-foreground">{event.detail}</span> : null}
          </p>
        ))}
      </HoverCardContent>
    </HoverCard>
  )
}
