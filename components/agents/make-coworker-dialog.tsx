"use client"
/** Settings → Agents: a connected app gets its own name (mockup docs/mockups/agents-v1.html, scene 5). */
import { useState } from "react"
import { useAction } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import {
  FormModal,
  FormModalBody,
  FormModalDescription,
  FormModalFooter,
  FormModalHeader,
  FormModalTitle,
} from "@/components/ui/form-modal"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toastError } from "@/lib/toast-helpers"
import { roleSummary } from "./agent-copy"
import { WebhookAddressHint } from "./agent-address-dialog"
import type { AgentApp } from "./settings-agents"

export function MakeCoworkerDialog({
  app,
  webhookUrl,
  onClose,
  onSecret,
}: {
  /** The app being made a coworker; null closes the dialog. */
  app: AgentApp | null
  webhookUrl: string | null
  onClose: () => void
  onSecret: (secret: string) => void
}) {
  return (
    <FormModal size="lg" open={app !== null} onOpenChange={(open) => !open && onClose()}>
      {app && <MakeForm key={app.connectionId} app={app} webhookUrl={webhookUrl} onClose={onClose} onSecret={onSecret} />}
    </FormModal>
  )
}

function MakeForm({
  app,
  webhookUrl,
  onClose,
  onSecret,
}: {
  app: AgentApp
  webhookUrl: string | null
  onClose: () => void
  onSecret: (secret: string) => void
}) {
  const makeCoworker = useAction(api.agents.manage.makeCoworker)
  const [name, setName] = useState(app.clientName)
  const [url, setUrl] = useState("")
  const [pending, setPending] = useState(false)
  const canSave = name.trim().length > 0 && !pending

  async function save() {
    if (!canSave) return
    setPending(true)
    try {
      const { secret, already } = await makeCoworker({ connectionId: app.connectionId, name, url: url.trim() || undefined })
      onClose()
      if (already) toast.info(`It already works as ${already}. Nothing was changed.`)
      else toast.success(`${name.trim()} is a coworker now.`)
      if (secret) onSecret(secret)
    } catch (err) {
      toastError(err, "Couldn't make it a coworker")
      setPending(false)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <FormModalHeader>
        <FormModalTitle>{app.removed ? `Add ${app.clientName} again` : `Make ${app.clientName} a coworker`}</FormModalTitle>
        <FormModalDescription>Everyone can tag it, assign it tasks and ask it. It answers in its own name.</FormModalDescription>
      </FormModalHeader>

      <FormModalBody>
        <Field>
          <FieldLabel htmlFor="agent-name">Name</FieldLabel>
          <Input id="agent-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" autoFocus />
        </Field>
        <Field>
          <FieldLabel htmlFor="agent-url">
            Wake-up address <span className="font-normal text-muted-foreground">(optional)</span>
          </FieldLabel>
          <Input
            id="agent-url"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://agent.example.com/hooks/agency-flow"
            className="font-mono"
          />
          <FieldDescription>
            Where it is told that somebody needs it. You can add it later.
            <WebhookAddressHint url={url} webhookUrl={webhookUrl} onUse={setUrl} />
          </FieldDescription>
        </Field>
        <div className="flex flex-col gap-1 text-sm">
          <p className="font-medium">What it can do</p>
          <p className="text-muted-foreground">{roleSummary(app.role)}</p>
          {!app.removed && (
            <p className="mt-2 text-muted-foreground">
              What it wrote so far stays under {app.mine ? "your" : `${app.person}'s`} name.
            </p>
          )}
        </div>
      </FormModalBody>

      <FormModalFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!canSave}>
          {pending && <Spinner />}
          {app.removed ? "Add again" : "Make it a coworker"}
        </Button>
      </FormModalFooter>
    </form>
  )
}
