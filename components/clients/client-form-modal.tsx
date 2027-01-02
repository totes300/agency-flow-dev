"use client"

import { useEffect, useRef, useState } from "react"
import { useMutation, useQuery } from "convex/react"
import { ChevronDownIcon } from "lucide-react"
import { flushSync } from "react-dom"
import { toast } from "sonner"

import {
  BILLING_FIELDS,
  clientFormValues,
  createClientArgs,
  isEmailOrEmpty,
  prefixOf,
  updateClientArgs,
  type ClientFormValues,
} from "@/components/clients/client-form-values"
import { ClientLogoButton } from "@/components/clients/client-logo-button"
import { CurrencyRows, currencyHint } from "@/components/currency/currency-rows"
import { RatesView } from "@/components/currency/rates-view"
import { toastCreated } from "@/components/currency/toast-created"
import { useCurrencyRates } from "@/components/currency/use-currency-rates"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { FormModal, FormModalView } from "@/components/ui/form-modal"
import { FormPanel, FormPanelRow, FormSection } from "@/components/ui/form-panel"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupHue } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/convex/_generated/api"
import type { Doc, Id } from "@/convex/_generated/dataModel"
import { CLIENT_COLOR_NAMES, type ClientColorName, type Currency } from "@/convex/lib/constants"
import { generateClientPrefix } from "@/convex/lib/helpers"
import { extractErrorMessage } from "@/lib/toast-helpers"

type ClientFormModalProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The client to edit; left out for a new one. */
  client?: (Doc<"clients"> & { logoUrl?: string | null }) | null
}

export function ClientFormModal(props: ClientFormModalProps) {
  // Every opening starts from the client as it is now.
  const [wasOpen, setWasOpen] = useState(props.open)
  const [visit, setVisit] = useState(0)
  if (props.open !== wasOpen) {
    setWasOpen(props.open)
    if (props.open) setVisit(visit + 1)
  }
  return <ClientFormDialog key={visit} {...props} />
}

function ClientFormDialog({ open, onOpenChange, ...props }: ClientFormModalProps) {
  const createClient = useMutation(api.clients.create)
  const updateClient = useMutation(api.clients.update)
  const removeClientLogo = useMutation(api.clients.removeClientLogo)
  const settings = useQuery(api.orgSettings.get, {})

  // The page forgets the client as soon as it closes the form, which is still fading out then.
  const [client] = useState(props.client ?? null)
  const [values, setValues] = useState(() => clientFormValues(client))
  const [pickedCurrency, setPickedCurrency] = useState<Currency>()
  const logo = useLogo(client)

  const [view, setView] = useState<"form" | "rates">("form")
  const [cameBack, setCameBack] = useState(false)
  const [isBillingOpen, setBillingOpen] = useState(false)
  const billing = useRef<HTMLDivElement>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  const defaultCurrency = settings === undefined ? undefined : ((settings?.defaultCurrency ?? "USD") as Currency)
  const currency = client ? (client.currency as Currency) : (pickedCurrency ?? defaultCurrency)
  const { rates, inUse } = useCurrencyRates(open ? currency : undefined)

  function set<Key extends keyof ClientFormValues>(key: Key, value: ClientFormValues[Key]) {
    setValues((before) => ({ ...before, [key]: value }))
  }

  function back() {
    setCameBack(true)
    setView("form")
  }

  async function handleSubmit() {
    if (!currency) return
    if (!isEmailOrEmpty(values.billingEmail)) {
      // Folded away, the field is not in the form, and the browser did not check it.
      flushSync(() => setBillingOpen(true))
      const field = billing.current?.querySelector<HTMLInputElement>("input[type=email]")
      field?.focus()
      field?.reportValidity()
      return
    }
    setSubmitting(true)
    setError("")
    try {
      if (client) {
        const removedLogo = logo.isRemoved ? client.logoStorageId : undefined
        await updateClient({ ...updateClientArgs(values, client), ...(removedLogo ? { logoStorageId: null } : {}) })
        if (removedLogo) await removeClientLogo({ clientId: client._id, storageId: removedLogo })
        else await logo.upload(client._id)
        toast.success("Changes saved")
      } else {
        const id = await createClient(createClientArgs(values, currency))
        // The client is there even when its logo is not: trying again would only make a second one.
        await logo.upload(id).catch(() => {})
        toastCreated(values.name.trim(), {
          currency,
          missing: rates ? rates.missing.people + rates.missing.work : 0,
        })
      }
      onOpenChange(false)
    } catch (err) {
      setError(extractErrorMessage(err, "Something went wrong"))
    } finally {
      setSubmitting(false)
    }
  }

  const prefixPlaceholder = client
    ? prefixOf(client) || "Not set"
    : values.name.trim()
      ? generateClientPrefix(values.name)
      : "From the name"

  return (
    <FormModal surface="sheet" open={open} onOpenChange={onOpenChange}>
      {view === "rates" && currency ? (
        <RatesView currency={currency} onDone={back} onBack={back} />
      ) : (
        <FormModalView
          title={client ? "Edit client" : "New client"}
          submitLabel={client ? "Save changes" : "Create client"}
          submitDisabled={!values.name.trim() || !currency}
          onSubmit={handleSubmit}
          busy={submitting}
          error={error}
          enter={cameBack ? "back" : undefined}
        >
          <div className="flex items-center gap-3.5">
            <ClientLogoButton
              name={values.name}
              logoUrl={logo.url}
              uploading={logo.isUploading}
              onSelect={logo.select}
              onRemove={logo.remove}
            />
            <Input
              variant="ghost"
              inputSize="title"
              value={values.name}
              onChange={(event) => set("name", event.target.value)}
              placeholder="Client name"
              aria-label="Client name"
              maxLength={200}
              autoComplete="off"
            />
          </div>

          <FormSection
            hint={
              client
                ? `Rates, hours and invoices use ${currency}. To bill in another currency, add a new client.`
                : currencyHint(currency, rates)
            }
          >
            <FormPanel>
              <CurrencyRows
                currency={currency}
                onCurrencyChange={client ? undefined : setPickedCurrency}
                rates={rates}
                inUse={inUse}
                defaultCurrency={defaultCurrency}
                onOpenRates={() => setView("rates")}
                focusRates={cameBack}
              />
              <FormPanelRow label="Prefix" htmlFor="client-prefix">
                <Input
                  id="client-prefix"
                  variant="cell"
                  value={values.prefix}
                  onChange={(event) => set("prefix", event.target.value)}
                  placeholder={prefixPlaceholder}
                  maxLength={10}
                  autoComplete="off"
                />
              </FormPanelRow>
            </FormPanel>
          </FormSection>

          {client ? (
            <FormPanel>
              <FormPanelRow label="Color" labelId="client-color-label">
                <RadioGroup
                  aria-labelledby="client-color-label"
                  value={values.color ?? ""}
                  onValueChange={(color) => set("color", color as ClientColorName)}
                  className="flex flex-1 flex-wrap gap-1 py-2 pl-1"
                >
                  {CLIENT_COLOR_NAMES.map((color) => (
                    <RadioGroupHue key={color} value={color} />
                  ))}
                </RadioGroup>
              </FormPanelRow>
              <FormPanelRow wide label="Show the prefix in task lists" htmlFor="client-use-prefix">
                <Switch
                  id="client-use-prefix"
                  checked={values.usePrefix}
                  onCheckedChange={(checked) => set("usePrefix", checked)}
                />
              </FormPanelRow>
              <FormPanelRow wide label="Send automatic emails" htmlFor="client-automatic-emails">
                <Switch
                  id="client-automatic-emails"
                  checked={values.automaticEmails}
                  onCheckedChange={(checked) => set("automaticEmails", checked)}
                />
              </FormPanelRow>
            </FormPanel>
          ) : null}

          <FormPanel>
            <Collapsible
              open={isBillingOpen}
              onOpenChange={(next) => {
                flushSync(() => setBillingOpen(next))
                if (next) billing.current?.querySelector("input")?.focus()
              }}
            >
              <CollapsibleTrigger className="group/fold flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-muted-subtle focus-ring sm:px-4">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">Billing details</span>
                  <span className="truncate text-ui text-muted-foreground">
                    {[values.billingName.trim(), values.billingCity.trim()].filter(Boolean).join(", ") ||
                      "Company, tax ID and address for invoices"}
                  </span>
                </span>
                <ChevronDownIcon
                  aria-hidden
                  className="size-4 shrink-0 text-subtle-foreground transition-transform ease-snap group-aria-expanded/fold:rotate-180 motion-reduce:transition-none"
                />
              </CollapsibleTrigger>
              <CollapsibleContent ref={billing}>
                {BILLING_FIELDS.map((field) => (
                  <FormPanelRow key={field.key} label={field.label} htmlFor={`client-${field.key}`}>
                    <Input
                      id={`client-${field.key}`}
                      variant="cell"
                      type={"type" in field ? field.type : "text"}
                      value={values[field.key]}
                      onChange={(event) => set(field.key, event.target.value)}
                      placeholder={field.placeholder}
                      autoComplete="off"
                    />
                  </FormPanelRow>
                ))}
              </CollapsibleContent>
            </Collapsible>
          </FormPanel>

          <FormPanel>
            <Textarea
              variant="panel"
              rows={1}
              value={values.notes}
              onChange={(event) => set("notes", event.target.value)}
              placeholder="Add a note for your team"
              aria-label="Notes"
            />
          </FormPanel>
        </FormModalView>
      )}
    </FormModal>
  )
}

/** The logo while the form is open: nothing is uploaded or removed before the client is saved. */
function useLogo(client: ClientFormModalProps["client"]) {
  const generateUploadUrl = useMutation(api.clients.generateUploadUrl)
  const updateClient = useMutation(api.clients.update)
  const removeClientLogo = useMutation(api.clients.removeClientLogo)
  const [picked, setPicked] = useState<{ file: File; url: string } | null>(null)
  const [removedStored, setRemovedStored] = useState(false)
  const [isUploading, setUploading] = useState(false)
  const pickedUrl = useRef<string | null>(null)
  const stored = client?.logoStorageId

  function preview(file: File | null) {
    if (pickedUrl.current) URL.revokeObjectURL(pickedUrl.current)
    pickedUrl.current = file && URL.createObjectURL(file)
    setPicked(file && pickedUrl.current ? { file, url: pickedUrl.current } : null)
  }
  useEffect(
    () => () => {
      if (pickedUrl.current) URL.revokeObjectURL(pickedUrl.current)
    },
    [],
  )

  return {
    url: picked?.url ?? (removedStored ? null : (client?.logoUrl ?? null)),
    isUploading,
    /** The stored logo goes, and no other takes its place. */
    isRemoved: removedStored && !picked,
    select: preview,
    remove() {
      preview(null)
      if (stored) setRemovedStored(true)
    },
    /** Uploads the picked file, if there is one. Says itself when it fails. */
    async upload(clientId: Id<"clients">) {
      if (!picked) return
      setUploading(true)
      try {
        const response = await fetch(await generateUploadUrl(), {
          method: "POST",
          headers: { "Content-Type": picked.file.type },
          body: picked.file,
        })
        if (!response.ok) throw new Error("Upload failed")
        const storageId: Id<"_storage"> | undefined = (await response.json())?.storageId
        if (!storageId) throw new Error("Upload did not return a storage ID")
        await updateClient({ id: clientId, logoStorageId: storageId })
        if (stored) {
          void removeClientLogo({ clientId, storageId: stored }).catch((err) => {
            toast.error(extractErrorMessage(err, "Failed to clean up old logo"))
          })
        }
      } catch (err) {
        toast.error("Failed to upload logo")
        throw err
      } finally {
        setUploading(false)
      }
    },
  }
}
