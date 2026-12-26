"use client"
/** Sets, changes or removes a coworker's wake-up address (convex/agents/address.ts). */
import { useState } from "react"
import { useAction, useMutation } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { authKeyArg } from "@/components/settings/webhook-endpoint-dialog"
import { ConfirmDialog } from "@/components/confirm-dialog"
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

/** Offers the workspace webhook's address; its key is copied on the server, never shown. */
export function WebhookAddressHint({ url, webhookUrl, onUse }: { url: string; webhookUrl: string | null; onUse: (url: string) => void }) {
  if (!webhookUrl || url.trim() === webhookUrl) return null
  return (
    <>
      {" "}
      <Button type="button" variant="link-quiet" size="inline" onClick={() => onUse(webhookUrl)}>
        Use the workspace webhook&apos;s address
      </Button>
    </>
  )
}

type Props = {
  agentId: Id<"coworkers">
  /** Null while it has none. `authKeyHint`: null without a key, "" for a short one. */
  address: { url: string; authKeyHint: string | null } | null
  webhookUrl: string | null
  onClose: () => void
  onSecret: (secret: string) => void
}

export function AgentAddressDialog({ open, ...props }: Props & { open: boolean }) {
  return (
    <FormModal size="lg" open={open} onOpenChange={(next) => !next && props.onClose()}>
      {/* Remounts per open, so the form starts from the saved values. */}
      {open && <AddressForm {...props} />}
    </FormModal>
  )
}

function AddressForm({ agentId, address, webhookUrl, onClose, onSecret }: Props) {
  const setAddress = useAction(api.agents.address.set)
  const clearAddress = useMutation(api.agents.address.clear)
  const [url, setUrl] = useState(address?.url ?? "")
  const [authKey, setAuthKey] = useState("")
  const [removeKey, setRemoveKey] = useState(false)
  const [pending, setPending] = useState(false)
  const [removing, setRemoving] = useState(false)
  // A key belongs to its address: with a new address the stored one is not kept.
  const keepsKey = address !== null && address.authKeyHint !== null && url.trim() === address.url && !removeKey

  async function run(action: () => Promise<void>, failed: string) {
    setPending(true)
    try {
      await action()
      onClose()
    } catch (err) {
      toastError(err, failed)
      setPending(false)
    }
  }

  const save = () =>
    run(async () => {
      const { secret } = await setAddress({ agentId, url, authKey: authKeyArg(authKey, removeKey) })
      if (secret) onSecret(secret)
    }, "Couldn't save the address")

  const remove = () =>
    run(async () => {
      await clearAddress({ agentId })
      toast.success("Address removed. Nothing can wake it now.")
    }, "Couldn't remove the address")

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (url.trim() && !pending) void save()
      }}
    >
      <FormModalHeader>
        <FormModalTitle>Wake-up address</FormModalTitle>
        <FormModalDescription>Where it is told that somebody needs it. It gets no other events.</FormModalDescription>
      </FormModalHeader>
      <FormModalBody>
        <Field>
          <FieldLabel htmlFor="agent-address-url">Address</FieldLabel>
          <Input
            id="agent-address-url"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://agent.example.com/hooks/agency-flow"
            className="font-mono"
            autoFocus
          />
          <FieldDescription>
            HTTPS with a host name.
            <WebhookAddressHint url={url} webhookUrl={webhookUrl} onUse={setUrl} />
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="agent-address-key">
            Authorization key <span className="font-normal text-muted-foreground">(optional)</span>
          </FieldLabel>
          <Input
            id="agent-address-key"
            type="password"
            autoComplete="new-password"
            value={authKey}
            onChange={(e) => setAuthKey(e.target.value)}
            placeholder={keepsKey ? `••••••••${address?.authKeyHint ?? ""} · leave empty to keep` : "Only if the agent gave you one"}
            className="font-mono"
          />
          {keepsKey && !authKey.trim() ? (
            <FieldDescription>
              <Button type="button" variant="link-quiet" size="inline" onClick={() => setRemoveKey(true)}>
                Remove key
              </Button>
            </FieldDescription>
          ) : removeKey && !authKey.trim() ? (
            <FieldDescription>
              The key will be removed when you save.{" "}
              <Button type="button" variant="link-quiet" size="inline" onClick={() => setRemoveKey(false)}>
                Keep key
              </Button>
            </FieldDescription>
          ) : null}
        </Field>
      </FormModalBody>
      <FormModalFooter>
        {address && (
          <Button type="button" variant="ghost" className="mr-auto" disabled={pending} onClick={() => setRemoving(true)}>
            Remove address
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!url.trim() || pending}>
          {pending && <Spinner />}
          Save
        </Button>
      </FormModalFooter>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Remove the wake-up address?"
        description="Its key is removed too, and nothing can wake the agent until it has an address again."
        confirmLabel="Remove address"
        variant="destructive"
        onConfirm={() => void remove()}
      />
    </form>
  )
}
