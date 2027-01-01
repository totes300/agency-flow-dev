"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import type { Id } from "@/convex/_generated/dataModel"
import { connectionDetails, connectionMeta, type ConnectionView } from "@/lib/connected-apps"
import { cn } from "@/lib/utils"

export type ConnectionRowData = ConnectionView & { id: Id<"mcpConnections"> }

type Pending = { kind: "revoke" | "allow"; row: ConnectionRowData } | null

/**
 * The user's MCP connections (owner decision D-REVOKE): name, connected or
 * revoked date and last use as quiet text, one ghost action per row —
 * Revoke, or Allow again on a revoked row — each confirmed first.
 * Presentational: the page passes the rows and the two actions.
 */
export function ConnectedAppsList({
  connections,
  now,
  onRevoke,
  onAllowAgain,
}: {
  connections: ConnectionRowData[]
  now: number
  onRevoke: (id: Id<"mcpConnections">) => Promise<void>
  onAllowAgain: (id: Id<"mcpConnections">) => Promise<void>
}) {
  const [pending, setPending] = useState<Pending>(null)
  const details = connectionDetails(connections)

  if (connections.length === 0) {
    return (
      <EmptyState art="plug" size="sm" title="No apps connected yet" description="An app appears here after its first request to Agency Flow." />
    )
  }

  async function confirm() {
    if (!pending) return
    const { kind, row } = pending
    setPending(null)
    if (kind === "revoke") await onRevoke(row.id)
    else await onAllowAgain(row.id)
  }

  return (
    <>
      <ul className="border-t border-border-subtle">
        {connections.map((row, index) => {
          const revoked = row.revokedAt !== null
          const detail = details[index]
          return (
            <li key={row.id} className="flex items-center gap-4 border-b border-border-subtle py-3">
              <div className="min-w-0 flex-1">
                <p className={cn("truncate text-sm font-medium", revoked && "text-muted-foreground")}>
                  {row.clientName}
                  {detail ? <span className="font-normal text-muted-foreground"> · {detail}</span> : null}
                </p>
                <p className="truncate text-xs text-muted-foreground">{connectionMeta(row, now)}{row.coworker ? ` · works as ${row.coworker}` : null}</p>
                {row.removed && (
                  <p className="text-xs text-muted-foreground">
                    {revoked
                      ? "It was a coworker and was removed. Allow it again first; then an admin can add it again."
                      : "It was a coworker and was removed, so it has no access. An admin can add it again unless you revoke it."}
                  </p>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setPending({ kind: revoked ? "allow" : "revoke", row })}
              >
                {revoked ? "Allow again" : "Revoke"}
              </Button>
            </li>
          )
        })}
      </ul>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null)
        }}
        title={pending?.kind === "allow" ? `Allow ${pending.row.clientName} again?` : `Revoke ${pending?.row.clientName ?? ""}?`}
        description={
          pending?.kind === "allow" && pending.row.removed
            ? "It was a coworker and was removed. After this an admin can add it again; until then it has no access."
            : pending?.kind === "allow"
              ? "It can use Agency Flow again in this workspace, with the connection it already has. If you disconnected it in the app, connect it there again."
              : "It is blocked in Agency Flow from its next request, in this workspace. The app still keeps its stored connection: to remove that too, disconnect Agency Flow in the app (Claude: Settings → Connectors; Codex: codex mcp logout agency-flow)."
        }
        confirmLabel={pending?.kind === "allow" ? "Allow again" : "Revoke"}
        variant={pending?.kind === "allow" ? "default" : "destructive"}
        onConfirm={() => void confirm()}
      />
    </>
  )
}
