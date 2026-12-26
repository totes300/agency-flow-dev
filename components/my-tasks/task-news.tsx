import { newsLines, type TodayNews } from "@/components/my-tasks/today-model"
import { Button } from "@/components/ui/button"
import { HoverCardContent } from "@/components/ui/hover-card"
import { formatRelativeTime } from "@/lib/format"

/**
 * What happened on the task since you last opened it: who did what, when, and
 * the words themselves (`lib/task-news.ts`). The line shows only a dot; this
 * opens on it and on the title. "Mark as read" clears the dot without opening
 * the task.
 */
export function TaskNewsCard({ news, onMarkRead }: { news: TodayNews; onMarkRead: () => void }) {
  const earlier = news.count - news.events.length
  return (
    <HoverCardContent align="start" alignOffset={-14} sideOffset={6} className="flex w-80 flex-col gap-2.5 px-3.5 pt-3 pb-2">
      {newsLines(news.events).map((line) => (
        <div key={line.id} className="text-ui">
          <p className="flex items-baseline gap-2 text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium text-foreground">{line.who}</span>
              {/* The words of a comment say that it is one. */}
              {line.did === "commented" && line.details.length > 0 ? null : ` ${line.did}`}
            </span>
            <span className="shrink-0 text-xs">{formatRelativeTime(line.at)}</span>
          </p>
          {line.details.map((detail, i) => (
            <p key={i} className="mt-0.5 line-clamp-2 break-words">
              {detail}
            </p>
          ))}
        </div>
      ))}
      <div className="-mr-2 flex h-6 items-center justify-between text-xs text-muted-foreground">
        {earlier > 0 ? <span>{`${earlier}${news.more ? "+" : ""} earlier`}</span> : <span />}
        <Button variant="quiet" size="xs" onClick={onMarkRead}>
          Mark as read
        </Button>
      </div>
    </HoverCardContent>
  )
}
