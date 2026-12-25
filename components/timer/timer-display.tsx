import { cn } from "@/lib/utils"

export function TimerDisplay({
  time,
  status,
  className,
}: {
  time: string
  status: "running" | "paused" | "committing"
  className?: string
}) {
  return (
    <div
      className={cn(
        "tabular-nums text-2xl font-normal tracking-tight",
        status === "running" && "text-destructive",
        status === "paused" && "text-muted-foreground",
        status === "committing" && "text-muted-foreground",
        className,
      )}
    >
      {time}
    </div>
  )
}
