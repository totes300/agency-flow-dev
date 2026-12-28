import type { ReactNode } from "react"
import { CheckCircle2Icon, PlugIcon, TriangleAlertIcon } from "lucide-react"
import { Tag } from "@/components/ui/tag"
import { formatTimestampDate } from "@/lib/format"

export type ConnectionBase = { problem: string | null; connectedAt: number; connectedBy: string }

/** One place messages leave from: what it is, how it is, and what can be done with it. */
export function ConnectionCard({ name, connection, actions, children }: { name: string; connection: ConnectionBase | null; actions: ReactNode; children: ReactNode }) {
  return (
    <article aria-label={name} className="flex flex-col gap-3 rounded-lg border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold">{name}</h3>
            <ConnectionTag connection={connection} />
          </div>
          <div className="flex flex-col gap-1 text-sm break-words">{children}</div>
          {connection ? (
            <p className="text-xs text-muted-foreground">
              Connected by {connection.connectedBy} on {formatTimestampDate(connection.connectedAt)}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>
      {connection?.problem ? (
        <p role="alert" className="flex items-start gap-1.5 text-ui text-destructive">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>{connection.problem} Nothing is sent until you connect it again.</span>
        </p>
      ) : null}
    </article>
  )
}

function ConnectionTag({ connection }: { connection: ConnectionBase | null }) {
  if (!connection) return <Tag icon={<PlugIcon aria-hidden />}>Not connected</Tag>
  if (connection.problem) {
    return (
      <Tag tone="destructive" icon={<TriangleAlertIcon aria-hidden />}>
        Does not work
      </Tag>
    )
  }
  return (
    <Tag tone="success" icon={<CheckCircle2Icon aria-hidden />}>
      Connected
    </Tag>
  )
}
