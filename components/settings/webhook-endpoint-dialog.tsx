"use client"
/**
 * Add / Edit webhook endpoint (Settings → Webhooks, mockup
 * docs/mockups/webhooks-settings.html frame C). The URL, the event filter
 * (all, or chosen families/types), an optional bearer key for receivers
 * that require one, and the OAuth clients whose writes are skipped (W5). Validation lives in convex/webhooks.ts; errors come back as
 * toasts. Create returns the signing secret, handed to `onCreated`.
 */
import { useState } from "react"
import { useAction, useMutation, useQuery } from "convex/react"
import { ChevronRightIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { ActivityType } from "@/convex/tasks/model"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import {
  FormModal,
  FormModalBody,
  FormModalDescription,
  FormModalFooter,
  FormModalHeader,
  FormModalTitle,
} from "@/components/ui/form-modal"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"
import { WEBHOOK_EVENT_FAMILIES, WEBHOOK_EVENT_LABELS, WEBHOOK_PICKER_TYPES } from "@/lib/webhook-events"

export type WebhookEndpointValues = {
  endpointId: Id<"webhookEndpoints">
  url: string
  eventTypes: string[] | null
  excludeClientIds: string[]
  /** Last 4 characters of the stored key, "" for a short key (set, nothing shown); null when there is none. */
  authKeyHint: string | null
}

/**
 * The `authKey` argument for `update`, from the dialog's state: a typed key
 * replaces, "Remove key" clears (`null`), otherwise omitted keeps the stored
 * one. A typed key wins over a pending removal.
 */
export function authKeyArg(typed: string, removeKey: boolean): string | null | undefined {
  if (typed.trim().length > 0) return typed
  return removeKey ? null : undefined
}

export function WebhookEndpointDialog({
  open,
  onOpenChange,
  endpoint,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Absent = Add endpoint. */
  endpoint?: WebhookEndpointValues
  onCreated: (secret: string) => void
}) {
  return (
    <FormModal open={open} onOpenChange={onOpenChange}>
      {/* Remount per open so the form starts from the saved values. */}
      {open && <EndpointForm endpoint={endpoint} onDone={() => onOpenChange(false)} onCreated={onCreated} />}
    </FormModal>
  )
}

function EndpointForm({
  endpoint,
  onDone,
  onCreated,
}: {
  endpoint?: WebhookEndpointValues
  onDone: () => void
  onCreated: (secret: string) => void
}) {
  const clients = useQuery(api.webhooks.connectedClients, {})
  const create = useAction(api.webhooks.create)
  const update = useMutation(api.webhooks.update)
  const [url, setUrl] = useState(endpoint?.url ?? "")
  const [mode, setMode] = useState<"all" | "selected">(endpoint?.eventTypes ? "selected" : "all")
  const [selected, setSelected] = useState<Set<string>>(new Set(endpoint?.eventTypes ?? []))
  const [excluded, setExcluded] = useState<Set<string>>(new Set(endpoint?.excludeClientIds ?? []))
  // Empty = keep the stored key (edit) or none (add); never prefilled with the key itself.
  const [authKey, setAuthKey] = useState("")
  const [removeKey, setRemoveKey] = useState(false)
  const typedKey = authKey.trim().length > 0
  const storedKey = endpoint?.authKeyHint !== undefined && endpoint?.authKeyHint !== null
  const hasKey = storedKey && !removeKey
  const [pending, setPending] = useState(false)

  const noEvents = mode === "selected" && selected.size === 0
  const canSave = url.trim().length > 0 && !noEvents && !pending

  async function handleSave() {
    if (!canSave) return
    setPending(true)
    // Every type chosen is the same as "all": store it as all, so new types are included.
    const eventTypes =
      mode === "all" || WEBHOOK_PICKER_TYPES.every((t) => selected.has(t))
        ? null
        : WEBHOOK_PICKER_TYPES.filter((t) => selected.has(t))
    const excludeClientIds = [...excluded]
    try {
      if (endpoint) {
        await update({
          endpointId: endpoint.endpointId,
          url: url.trim(),
          eventTypes,
          excludeClientIds,
          authKey: authKeyArg(authKey, removeKey),
        })
      } else {
        const { secret } = await create({
          url: url.trim(),
          eventTypes: eventTypes ?? undefined,
          excludeClientIds,
          authKey: authKeyArg(authKey, false) ?? undefined,
        })
        onCreated(secret)
      }
      onDone()
    } catch (err) {
      toastError(err, endpoint ? "Couldn't save the endpoint" : "Couldn't add the endpoint")
    } finally {
      setPending(false)
    }
  }

  const toggle = (set: Set<string>, keys: readonly string[], on: boolean) => {
    const next = new Set(set)
    for (const key of keys) {
      if (on) next.add(key)
      else next.delete(key)
    }
    return next
  }

  // Display names that collide get their client id next to them.
  const nameCounts = new Map<string, number>()
  for (const c of clients ?? []) nameCounts.set(c.clientName, (nameCounts.get(c.clientName) ?? 0) + 1)

  return (
    <>
      <FormModalHeader>
        <FormModalTitle>{endpoint ? "Edit endpoint" : "Add endpoint"}</FormModalTitle>
        <FormModalDescription>
          {endpoint ? "Changes apply to the next event." : "Every task change is sent here as a signed POST."}
        </FormModalDescription>
      </FormModalHeader>

      <FormModalBody>
        <Field>
          <FieldLabel htmlFor="webhook-url">Endpoint URL</FieldLabel>
          <Input
            id="webhook-url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://agent.example.com/hooks/agency-flow"
            className="font-mono"
            autoFocus
          />
          <FieldDescription>HTTPS with a host name. No IP addresses, localhost or internal hosts.</FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="webhook-auth-key">
            Authorization key <span className="font-normal text-muted-foreground">(optional)</span>
          </FieldLabel>
          <Input
            id="webhook-auth-key"
            type="password"
            autoComplete="new-password"
            value={authKey}
            onChange={(e) => setAuthKey(e.target.value)}
            placeholder={hasKey ? `••••••••${endpoint?.authKeyHint ?? ""} · leave empty to keep` : "Paste the key your receiver gave you"}
            className="font-mono"
          />
          <FieldDescription>
            Only if your receiver asks for one, e.g. a Cursor automation. Sent as{" "}
            <code className="font-mono">Authorization: Bearer &lt;key&gt;</code>.
            {hasKey && !typedKey && (
              <>
                {" "}
                <Button
                  type="button"
                  variant="link-quiet"
                  size="inline"
                  onClick={() => setRemoveKey(true)}
                >
                  Remove key
                </Button>
              </>
            )}
            {storedKey && removeKey && !typedKey && (
              <>
                {" "}
                The key will be removed when you save.{" "}
                <Button
                  type="button"
                  variant="link-quiet"
                  size="inline"
                  onClick={() => setRemoveKey(false)}
                >
                  Keep key
                </Button>
              </>
            )}
          </FieldDescription>
        </Field>

        <FieldSet>
          <FieldLegend variant="label">Events</FieldLegend>
          <RadioGroup value={mode} onValueChange={(v) => setMode(v as "all" | "selected")}>
            <Field orientation="horizontal">
              <RadioGroupItem value="all" id="webhook-events-all" />
              <FieldLabel htmlFor="webhook-events-all" className="font-normal">All events</FieldLabel>
            </Field>
            <Field orientation="horizontal">
              <RadioGroupItem value="selected" id="webhook-events-selected" />
              <FieldLabel htmlFor="webhook-events-selected" className="font-normal">Only selected</FieldLabel>
            </Field>
          </RadioGroup>
          {mode === "selected" && (
            <div className="overflow-hidden rounded-lg border">
              {WEBHOOK_EVENT_FAMILIES.map((family) => (
                <EventFamilyRow
                  key={family.key}
                  label={family.label}
                  types={family.types}
                  selected={selected}
                  onToggle={(keys, on) => setSelected((s) => toggle(s, keys, on))}
                />
              ))}
            </div>
          )}
          {noEvents && <FieldDescription>Choose at least one event.</FieldDescription>}
        </FieldSet>

        <FieldSet>
          <FieldLegend variant="label">Skip writes by</FieldLegend>
          {clients === undefined ? null : clients.length === 0 ? (
            <p className="text-sm text-muted-foreground">No apps have connected to this workspace yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {clients.map((c) => (
                <label key={c.clientId} className="flex min-w-0 items-center gap-2 text-sm">
                  <Checkbox
                    checked={excluded.has(c.clientId)}
                    onCheckedChange={(on) => setExcluded((s) => toggle(s, [c.clientId], on === true))}
                  />
                  <span className="truncate">{c.clientName}</span>
                  {(nameCounts.get(c.clientName) ?? 0) > 1 && (
                    <span className="truncate font-mono text-xs text-muted-foreground">{c.clientId}</span>
                  )}
                </label>
              ))}
            </div>
          )}
          <FieldDescription>
            So your agent isn&apos;t woken by its own writes. Apps from this workspace&apos;s Connected apps.
          </FieldDescription>
        </FieldSet>
      </FormModalBody>

      <FormModalFooter>
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button onClick={handleSave} disabled={!canSave}>
          {pending && <Spinner />}
          {endpoint ? "Save" : "Add endpoint"}
        </Button>
      </FormModalFooter>
    </>
  )
}

/** One family: a tri-state checkbox for all its types; families with several types expand to pick single ones. */
function EventFamilyRow({
  label,
  types,
  selected,
  onToggle,
}: {
  label: string
  types: readonly ActivityType[]
  selected: Set<string>
  onToggle: (keys: readonly string[], on: boolean) => void
}) {
  const chosen = types.filter((t) => selected.has(t)).length
  const state = chosen === 0 ? false : chosen === types.length ? true : ("indeterminate" as const)
  const [expanded, setExpanded] = useState(state === "indeterminate")
  const expandable = types.length > 1

  return (
    <div className="border-t first:border-t-0">
      <div className="flex items-center gap-2 px-3 py-2 text-sm">
        <Checkbox checked={state} onCheckedChange={() => onToggle(types, state !== true)} aria-label={label} />
        <button
          type="button"
          className="flex flex-1 items-center gap-2 rounded-md text-left font-medium focus-ring"
          onClick={() => (expandable ? setExpanded((e) => !e) : onToggle(types, state !== true))}
        >
          {label}
          <span className="ml-auto text-xs font-normal text-muted-foreground">
            {state === "indeterminate" ? `${chosen} of ${types.length}` : types.length}
          </span>
          {expandable && (
            <ChevronRightIcon
              className={cn("size-3.5 text-muted-foreground transition-transform", expanded && "rotate-90")}
              aria-hidden
            />
          )}
        </button>
      </div>
      {expandable && expanded && (
        <div className="grid grid-cols-1 gap-x-3 gap-y-1 pb-2.5 pl-8.5 pr-3 sm:grid-cols-2">
          {types.map((type) => (
            <label key={type} className="flex items-center gap-2 py-0.5 text-sm text-foreground">
              <Checkbox checked={selected.has(type)} onCheckedChange={(on) => onToggle([type], on === true)} />
              {WEBHOOK_EVENT_LABELS[type]}
            </label>
          ))}
        </div>
      )}
    </div>
  )
}
