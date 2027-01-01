"use client"
/**
 * Settings → Agents (docs/prd-agent-coworkers.md; mockup
 * docs/mockups/agents-v1.html, scene 5): the workspace's coworkers and the
 * apps that work in a person's name, and one coworker's own page. Every
 * function is admin-only in Convex (convex/agents/); the route is too.
 */
import { useState } from "react"
import { useConvexAuth, useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { ChevronRightIcon } from "lucide-react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { AgentMark } from "@/components/agents/runs"
import { EmptyState } from "@/components/empty-state"
import { SettingsSection } from "@/components/settings/settings-section"
import { WebhookSecretDialog } from "@/components/settings/webhook-secret-dialog"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { UserAvatar } from "@/components/user-avatar"
import { connectionDetails } from "@/lib/connected-apps"
import { formatRelativeTime } from "@/lib/format"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { extractErrorMessage, toastError } from "@/lib/toast-helpers"
import { agentStatus, roleLabel } from "./agent-copy"
import { AgentDetail } from "./agent-detail"
import { AgentBox, AgentRow } from "./agent-row"
import { MakeCoworkerDialog } from "./make-coworker-dialog"

export type AgentsList = FunctionReturnType<typeof api.agents.manage.list>
export type AgentApp = AgentsList["apps"][number]

export function SettingsAgents() {
  const { isAuthenticated } = useConvexAuth()
  const { data, error } = useOptionalQuery(api.agents.manage.list, isAuthenticated ? {} : "skip")
  const [openId, setOpenId] = useState<Id<"coworkers"> | null>(null)
  const [making, setMaking] = useState<AgentApp | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [answering, setAnswering] = useState<Id<"mcpConnections"> | null>(null)
  const linkConnection = useMutation(api.agents.manage.linkConnection)
  const keepSeparate = useMutation(api.agents.manage.keepSeparate)

  async function answer(app: AgentApp, same: AgentApp["sameAs"]) {
    setAnswering(app.connectionId)
    try {
      if (same) {
        await linkConnection({ connectionId: app.connectionId, agentId: same.agentId })
        toast.success(`${app.clientName} works as ${same.name} now.`)
      } else {
        await keepSeparate({ connectionId: app.connectionId })
      }
    } catch (err) {
      toastError(err, "Couldn't save your answer")
    } finally {
      setAnswering(null)
    }
  }

  return (
    <>
      {openId ? (
        <AgentDetail key={openId} agentId={openId} webhookUrl={data?.webhookUrl ?? null} onBack={() => setOpenId(null)} onSecret={setSecret} />
      ) : (
        <SettingsSection
          title="Agents"
          description="An agent can be a coworker with its own name, or work in the name of the person who connected it."
        >
          {error ? (
            <div className="rounded-xl border bg-card">
              <EmptyState art="unplugged" size="sm" title="Couldn't load the agents" description={extractErrorMessage(error, "Reload the page to try again.")} />
            </div>
          ) : data === undefined ? (
            <Skeleton className="h-51 w-full rounded-xl" />
          ) : data.coworkers.length === 0 && data.apps.length === 0 ? (
            <div className="rounded-xl border bg-card">
              <EmptyState
                art="laptop"
                size="sm"
                title="No agents yet"
                description="Connect an AI app under Connected apps. After its first request it appears here."
              />
            </div>
          ) : (
            <AgentsLists data={data} answering={answering} onOpen={setOpenId} onMake={setMaking} onAnswer={answer} />
          )}
        </SettingsSection>
      )}
      <MakeCoworkerDialog app={making} webhookUrl={data?.webhookUrl ?? null} onClose={() => setMaking(null)} onSecret={setSecret} />
      <WebhookSecretDialog secret={secret} onClose={() => setSecret(null)} />
    </>
  )
}

/** Both lists. Presentational: the tab passes the rows and the actions. */
export function AgentsLists({
  data,
  answering,
  onOpen,
  onMake,
  onAnswer,
}: {
  data: Pick<AgentsList, "coworkers" | "apps">
  /** The row whose "same coworker?" answer is being saved. */
  answering: Id<"mcpConnections"> | null
  onOpen: (id: Id<"coworkers">) => void
  onMake: (app: AgentApp) => void
  onAnswer: (app: AgentApp, same: AgentApp["sameAs"]) => void
}) {
  const { coworkers, apps } = data
  const details = connectionDetails(apps)
  // One strong button only while there is one obvious thing to do here.
  const single = coworkers.length === 0 && apps.filter((a) => a.mine).length === 1

  return (
    <div className="flex flex-col gap-6">
      {coworkers.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-ui font-medium text-muted-foreground">Coworkers</h3>
          <AgentBox>
            {coworkers.map((agent) => (
              <button
                key={agent.id}
                type="button"
                onClick={() => onOpen(agent.id)}
                className="flex w-full items-center gap-3 border-t border-border-subtle px-4 py-3 text-left transition-colors first:border-t-0 hover:bg-muted-subtle focus-ring"
              >
                <UserAvatar name={agent.name} imageUrl={agent.imageUrl} isAgent />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                    <span className="truncate">{agent.name}</span>
                    <AgentMark />
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {roleLabel(agent.role)}, works for {agent.worksFor}
                  </span>
                </span>
                <span className="shrink-0 text-ui text-muted-foreground">{agentStatus(agent)}</span>
                <ChevronRightIcon className="size-4 shrink-0 text-subtle-foreground" aria-hidden />
              </button>
            ))}
          </AgentBox>
        </section>
      )}

      {apps.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-ui font-medium text-muted-foreground">
            {coworkers.length > 0 ? "Working for one person" : "Connected apps"}
          </h3>
          <AgentBox>
            {apps.map((app, i) => (
              <AgentRow
                key={app.connectionId}
                leading={<UserAvatar name={app.clientName} />}
                title={
                  <span className="truncate">
                    {app.clientName}
                    {details[i] ? <span className="font-normal text-muted-foreground"> · {details[i]}</span> : null}
                  </span>
                }
                description={appDescription(app)}
              >
                {app.sameAs ? (
                  <>
                    <Button variant="outline" size="sm" disabled={answering === app.connectionId} onClick={() => onAnswer(app, app.sameAs)}>
                      Yes, the same
                    </Button>
                    <Button variant="ghost" size="sm" disabled={answering === app.connectionId} onClick={() => onAnswer(app, null)}>
                      No
                    </Button>
                  </>
                ) : app.removed ? (
                  <Button variant="outline" size="sm" onClick={() => onMake(app)}>
                    Add again
                  </Button>
                ) : app.mine ? (
                  <Button variant={single ? "default" : "outline"} size="sm" onClick={() => onMake(app)}>
                    Make it a coworker
                  </Button>
                ) : (
                  formatRelativeTime(app.lastUsedAt)
                )}
              </AgentRow>
            ))}
          </AgentBox>
        </section>
      )}
    </div>
  )
}

function appDescription(app: AgentApp): string {
  const who = app.mine ? "You" : app.person
  if (app.sameAs) return `${who} connected it again. Is it the same coworker as ${app.sameAs.name}?`
  if (app.removed) return "It was a coworker and was removed. It has no access until you add it again."
  if (app.mine) return "Works in your name. Nobody can tag it, and you get no notice of its answers."
  return `${app.person} connected it. It writes as ${app.person}, via ${app.clientName}.`
}
