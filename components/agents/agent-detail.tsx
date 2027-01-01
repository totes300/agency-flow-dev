"use client"
/** One coworker's page in Settings → Agents (mockup docs/mockups/agents-v1.html, scene 5). */
import { useState } from "react"
import { useAction, useMutation } from "convex/react"
import { ChevronLeftIcon, EllipsisIcon, PencilIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { AgentMark } from "@/components/agents/runs"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { UserAvatar } from "@/components/user-avatar"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { extractErrorMessage, toastError } from "@/lib/toast-helpers"
import { AgentAddressDialog } from "./agent-address-dialog"
import { agentStatusLine, roleLabel, roleSummary, shortAddress } from "./agent-copy"
import { AgentBox, AgentRow } from "./agent-row"
import { RecentWork } from "./recent-work"

export function AgentDetail({
  agentId,
  webhookUrl,
  onBack,
  onSecret,
}: {
  agentId: Id<"coworkers">
  webhookUrl: string | null
  onBack: () => void
  onSecret: (secret: string) => void
}) {
  const { data: agent, error } = useOptionalQuery(api.agents.manage.get, { agentId })
  const setPaused = useMutation(api.agents.manage.setPaused)
  const setRole = useMutation(api.agents.manage.setRole)
  const rename = useMutation(api.agents.manage.rename)
  const remove = useMutation(api.agents.manage.remove)
  const sendTest = useAction(api.agents.address.sendTest)
  // Each by itself: a test takes a while, and the end of another change must not free its button.
  const [busy, setBusy] = useState({ pause: false, test: false, role: false })
  const [dialog, setDialog] = useState<"rename" | "remove" | "address" | null>(null)

  async function run(what: keyof typeof busy, action: () => Promise<unknown>, failed: string) {
    setBusy((now) => ({ ...now, [what]: true }))
    try {
      await action()
    } catch (err) {
      toastError(err, failed)
    } finally {
      setBusy((now) => ({ ...now, [what]: false }))
    }
  }

  const test = () =>
    run(
      "test",
      async () => {
        const result = await sendTest({ agentId })
        if (result.status === "ok") toast.success("Address reached. Tag it in a task to see it answer.")
        else toast.error(result.httpStatus ? `The address answered with an error (HTTP ${result.httpStatus}).` : "The address didn't answer.")
      },
      "Couldn't send the test",
    )

  const back = (
    <Button variant="ghost" size="sm" className="-ml-2 self-start" onClick={onBack} autoFocus>
      <ChevronLeftIcon />
      Agents
    </Button>
  )

  if (error || agent === null) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <div className="rounded-xl border bg-card">
          <EmptyState
            art={error ? "unplugged" : "tornPage"}
            size="sm"
            title={error ? "Couldn't load this agent" : "This agent was removed"}
            description={error ? extractErrorMessage(error, "Reload the page to try again.") : "What it wrote stays under its name."}
          />
        </div>
      </div>
    )
  }
  if (agent === undefined) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    )
  }

  const state = { paused: agent.paused, connected: agent.connected, hasAddress: agent.address !== null }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        {back}
        <div className="flex items-center gap-3">
          <UserAvatar name={agent.name} imageUrl={agent.imageUrl} size="lg" isAgent />
          <div className="min-w-0 flex-1">
            <h2 className="flex min-w-0 items-center gap-2 text-base font-semibold">
              <span className="truncate">{agent.name}</span>
              <AgentMark />
            </h2>
            <p className="text-ui text-muted-foreground">{agentStatusLine(state, agent.worksFor)}</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={busy.pause}
            onClick={() => void run("pause", () => setPaused({ agentId, paused: !agent.paused }), "Couldn't change it")}
          >
            {agent.paused ? "Resume" : "Pause"}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Agent actions">
                <EllipsisIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => setDialog("rename")}>
                <PencilIcon />
                Rename
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setDialog("remove")}>
                <Trash2Icon />
                Remove agent
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <AgentBox>
        <AgentRow title="Role" description={roleSummary(agent.role)}>
          {agent.canBeAdmin ? (
            <Select
              value={agent.role}
              disabled={busy.role}
              onValueChange={(role) =>
                void run("role", () => setRole({ agentId, role: role as "admin" | "member" }), "Couldn't change the role")
              }
            >
              <SelectTrigger size="sm" className="w-28" aria-label="Role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="admin">{roleLabel("admin")}</SelectItem>
                  <SelectItem value="member">{roleLabel("member")}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          ) : (
            roleLabel(agent.role)
          )}
        </AgentRow>
        <AgentRow title="Works for" description="It can also read this person's Inbox.">
          {agent.worksFor}
        </AgentRow>
        <AgentRow title="What wakes it" description="Somebody tags it, assigns it a task, or replies in a conversation it is in." />
        <AgentRow
          title="Wake-up address"
          description={
            agent.address ? <span className="font-mono break-all">{shortAddress(agent.address.url)}</span> : "Not set, so nothing can wake it."
          }
        >
          <Button variant={agent.address ? "ghost" : "outline"} size="sm" onClick={() => setDialog("address")}>
            {agent.address ? "Change" : "Add address"}
          </Button>
          {agent.address && (
            <Button variant="outline" size="sm" disabled={busy.test} onClick={() => void test()}>
              {busy.test && <Spinner />}
              Send test
            </Button>
          )}
        </AgentRow>
      </AgentBox>

      <RecentWork agentId={agentId} />

      <AgentAddressDialog
        open={dialog === "address"}
        agentId={agentId}
        address={agent.address}
        webhookUrl={webhookUrl}
        onClose={() => setDialog(null)}
        onSecret={onSecret}
      />
      <RenameDialog
        open={dialog === "rename"}
        name={agent.name}
        onClose={() => setDialog(null)}
        onRename={async (name) => {
          await rename({ agentId, name })
        }}
      />
      <ConfirmDialog
        open={dialog === "remove"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Remove ${agent.name}?`}
        description="Its app has no access from its next request on, and nobody can tag or assign it. What it wrote stays under its name. You can add it again later."
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={async () => {
          try {
            await remove({ agentId })
            onBack()
            toast.success(`${agent.name} was removed.`)
          } catch (err) {
            toastError(err, "Couldn't remove the agent")
          }
        }}
      />
    </div>
  )
}

function RenameDialog({
  open,
  name,
  onClose,
  onRename,
}: {
  open: boolean
  name: string
  onClose: () => void
  onRename: (name: string) => Promise<void>
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
        {open && <RenameForm name={name} onClose={onClose} onRename={onRename} />}
      </DialogContent>
    </Dialog>
  )
}

function RenameForm({ name, onClose, onRename }: { name: string; onClose: () => void; onRename: (name: string) => Promise<void> }) {
  const [value, setValue] = useState(name)
  const [pending, setPending] = useState(false)

  async function save() {
    setPending(true)
    try {
      await onRename(value)
      onClose()
    } catch (err) {
      toastError(err, "Couldn't rename the agent")
      setPending(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim() && !pending) void save()
      }}
    >
      <DialogHeader>
        <DialogTitle>Rename agent</DialogTitle>
      </DialogHeader>
      <Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={60} aria-label="Name" autoFocus />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!value.trim() || pending}>
          Save
        </Button>
      </DialogFooter>
    </form>
  )
}
