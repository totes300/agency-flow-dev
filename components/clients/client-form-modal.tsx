"use client"

import { useState, useEffect, useRef } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Textarea } from "@/components/ui/textarea"
import { DialogClose } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { Checkbox } from "@/components/ui/checkbox"
import { ColorSwatchPicker } from "@/components/color-swatch-picker"
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field"
import {
  FormModal,
  FormModalDescription,
  FormModalFooter,
  FormModalHeader,
  FormModalTitle,
} from "@/components/ui/form-modal"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { ImageIcon, Trash2Icon } from "lucide-react"
import { CLIENT_COLOR_NAMES, CURRENCIES } from "@/convex/lib/constants"
import { toast } from "sonner"
import { extractErrorMessage } from "@/lib/toast-helpers"
import Image from "next/image"
import { validateLogoFile } from "@/lib/file-upload"
import type { ClientColorName, Currency } from "@/convex/lib/constants"
import type { Doc, Id } from "@/convex/_generated/dataModel"

type ClientFormModalProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  client?: (Doc<"clients"> & { logoUrl?: string | null }) | null
  defaultCurrency?: string
}

export function ClientFormModal({ open, onOpenChange, client, defaultCurrency = "USD" }: ClientFormModalProps) {
  const createClient = useMutation(api.clients.create)
  const updateClient = useMutation(api.clients.update)
  const generateUploadUrl = useMutation(api.clients.generateUploadUrl)
  const removeClientLogo = useMutation(api.clients.removeClientLogo)

  const isEdit = Boolean(client)

  // General
  const [name, setName] = useState("")
  const [currency, setCurrency] = useState(defaultCurrency)
  const [prefix, setPrefix] = useState("")
  const [usePrefix, setUsePrefix] = useState(false)
  // Undefined for a new client: the server picks one
  const [color, setColor] = useState<ClientColorName>()
  // Logo
  const [logoPreview, setLogoPreview] = useState<string | null>(null)
  const [pendingLogoFile, setPendingLogoFile] = useState<File | null>(null)
  const [removeExistingLogo, setRemoveExistingLogo] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const logoPreviewUrlRef = useRef<string | null>(null)
  // Only of a client that exists
  const [noAutomaticEmail, setNoAutomaticEmail] = useState(false)
  // Billing
  const [billingName, setBillingName] = useState("")
  const [taxId, setTaxId] = useState("")
  const [billingEmail, setBillingEmail] = useState("")
  const [billingCountry, setBillingCountry] = useState("")
  const [billingCity, setBillingCity] = useState("")
  const [billingZip, setBillingZip] = useState("")
  const [billingStreet, setBillingStreet] = useState("")
  const [billingStreet2, setBillingStreet2] = useState("")
  // Notes
  const [notes, setNotes] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  // Resolve logo from the client prop (parent already enriches with logoUrl)
  const resolvedLogoUrl = client?.logoUrl ?? null
  const resolvedLogoStorageId = client?.logoStorageId ?? null

  const prevOpenRef = useRef(false)
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current
    prevOpenRef.current = open

    if (!justOpened) return

    if (client) {
      setName(client.name)
      setCurrency(client.currency)
      setPrefix(client.prefix ?? client.invoicePrefix ?? "")
      setUsePrefix(client.usePrefix ?? false)
      setColor(client.color)
      setNoAutomaticEmail(client.noAutomaticEmail ?? false)
      setBillingName(client.billingName ?? "")
      setTaxId(client.taxId ?? "")
      setBillingEmail(client.billingEmail ?? "")
      setBillingCountry(client.billingCountry ?? "")
      setBillingCity(client.billingCity ?? "")
      setBillingZip(client.billingZip ?? "")
      setBillingStreet(client.billingStreet ?? "")
      setBillingStreet2(client.billingStreet2 ?? "")
      setNotes(client.notes ?? "")
    } else {
      setName("")
      setCurrency(defaultCurrency)
      setPrefix("")
      setUsePrefix(false)
      setColor(undefined)
      setBillingName("")
      setTaxId("")
      setBillingEmail("")
      setBillingCountry("")
      setBillingCity("")
      setBillingZip("")
      setBillingStreet("")
      setBillingStreet2("")
      setNotes("")
    }
    if (logoPreviewUrlRef.current) {
      URL.revokeObjectURL(logoPreviewUrlRef.current)
      logoPreviewUrlRef.current = null
    }
    setLogoPreview(null)
    setPendingLogoFile(null)
    setRemoveExistingLogo(false)
    setError("")
  }, [open, client, defaultCurrency])

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ""

    const validationError = validateLogoFile(file)
    if (validationError) {
      toast.error(validationError)
      return
    }

    if (logoPreviewUrlRef.current) {
      URL.revokeObjectURL(logoPreviewUrlRef.current)
    }
    const url = URL.createObjectURL(file)
    logoPreviewUrlRef.current = url
    setPendingLogoFile(file)
    setLogoPreview(url)
  }

  function handleRemoveLogo() {
    if (logoPreviewUrlRef.current) {
      URL.revokeObjectURL(logoPreviewUrlRef.current)
      logoPreviewUrlRef.current = null
    }
    setPendingLogoFile(null)
    setLogoPreview(null)
    if (resolvedLogoStorageId) {
      setRemoveExistingLogo(true)
    }
  }

  async function uploadLogo(clientId: Id<"clients">) {
    if (!pendingLogoFile) return

    setUploading(true)
    try {
      const uploadUrl = await generateUploadUrl()
      const response = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": pendingLogoFile.type },
        body: pendingLogoFile,
      })
      if (!response.ok) throw new Error("Upload failed")
      const json = await response.json()
      const storageId = json?.storageId
      if (!storageId) throw new Error("Upload did not return a storage ID")

      await updateClient({ id: clientId, logoStorageId: storageId })

      // Remove old logo after successful update
      if (resolvedLogoStorageId) {
        void removeClientLogo({ clientId, storageId: resolvedLogoStorageId }).catch((err) => {
          toast.error(extractErrorMessage(err, "Failed to clean up old logo"))
        })
      }
    } catch (err) {
      toast.error("Failed to upload logo")
      throw err
    } finally {
      setUploading(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return

    setSubmitting(true)
    setError("")

    const payload = {
      name: name.trim(),
      currency: currency as Currency,
      prefix: prefix.trim() || undefined,
      usePrefix,
      color,
      billingName: billingName || undefined,
      billingEmail: billingEmail || undefined,
      billingCountry: billingCountry || undefined,
      billingCity: billingCity || undefined,
      billingZip: billingZip || undefined,
      billingStreet: billingStreet || undefined,
      billingStreet2: billingStreet2 || undefined,
      taxId: taxId || undefined,
      notes: notes || undefined,
    }

    try {
      if (isEdit && client) {
        // Exclude currency from update — immutable after creation
        const { currency: _currency, ...updateFields } = payload
        const updatePayload = {
          id: client._id,
          ...updateFields,
          noAutomaticEmail,
          ...(removeExistingLogo && resolvedLogoStorageId && !pendingLogoFile
            ? { logoStorageId: null as null }
            : {}),
        }
        await updateClient(updatePayload)
        if (removeExistingLogo && resolvedLogoStorageId && !pendingLogoFile) {
          await removeClientLogo({ clientId: client._id, storageId: resolvedLogoStorageId })
        } else if (pendingLogoFile) {
          await uploadLogo(client._id)
        }
      } else {
        const newId = await createClient(payload)
        if (pendingLogoFile) {
          await uploadLogo(newId)
        }
      }
      onOpenChange(false)
    } catch (err) {
      setError(extractErrorMessage(err, "Something went wrong"))
    } finally {
      setSubmitting(false)
    }
  }

  // Which logo to show: pending preview > existing logo (unless flagged for removal) > nothing
  const displayLogoUrl = logoPreview ?? (removeExistingLogo ? null : resolvedLogoUrl)

  return (
    <FormModal
      open={open}
      onOpenChange={(v) => { if (!submitting) onOpenChange(v) }}
      size="3xl"
    >
      <FormModalHeader>
        <FormModalTitle>{isEdit ? "Edit client" : "New client"}</FormModalTitle>
        <FormModalDescription>
          {isEdit ? "Update client details and billing information." : "Add a new client to your organization."}
        </FormModalDescription>
      </FormModalHeader>

      <form onSubmit={handleSubmit}>
          <div className="flex flex-col gap-6 sm:flex-row sm:gap-0">
            {/* ── Left column: Client ──────────────────── */}
            <div className="flex flex-1 flex-col gap-6 sm:pr-8">
              <p className="text-xs font-medium text-muted-foreground">
                Client
              </p>

              {/* Logo */}
              <input
                ref={fileInputRef}
                type="file"
                accept=".png,.jpg,.jpeg,.svg"
                onChange={handleFileSelect}
                className="hidden"
                aria-label="Upload client logo"
              />
              <div className="flex items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Upload client logo"
                  className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed border-border bg-muted-subtle transition-colors hover:bg-muted focus-ring"
                >
                  {uploading ? (
                    <Spinner className="m-auto size-4 text-muted-foreground" />
                  ) : displayLogoUrl ? (
                    <div className="relative size-full">
                      <Image src={displayLogoUrl} alt="" fill className="object-contain" />
                    </div>
                  ) : (
                    <ImageIcon className="m-auto size-4 text-subtle-foreground" />
                  )}
                </button>
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <Label className="cursor-pointer" onClick={() => fileInputRef.current?.click()}>
                      Logo
                    </Label>
                    {displayLogoUrl && (
                      <Button
                        type="button"
                        variant="quiet-destructive"
                        size="icon-xs"
                        aria-label="Remove logo"
                        onClick={handleRemoveLogo}
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </div>
                  <p className="text-2xs text-muted-foreground">PNG, JPG or SVG · Max 2MB</p>
                </div>
              </div>

              {/* Client Name */}
              <Field>
                <FieldLabel htmlFor="client-name">Client name</FieldLabel>
                <Input
                  id="client-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Acme Corp"
                  autoFocus
                />
              </Field>

              {/* Currency + Prefix — 50/50 */}
              <div className="grid grid-cols-2 gap-4">
                <Field>
                  <FieldLabel htmlFor="client-currency">Currency</FieldLabel>
                  <Select
                    value={currency}
                    onValueChange={setCurrency}
                    disabled={isEdit}
                  >
                    <SelectTrigger id="client-currency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CURRENCIES.map((c) => (
                        <SelectItem key={c} value={c}>{c}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="client-prefix">Prefix</FieldLabel>
                  <Input
                    id="client-prefix"
                    value={prefix}
                    onChange={(e) => setPrefix(e.target.value)}
                    placeholder="Auto from name"
                    maxLength={10}
                  />
                </Field>
              </div>

              {/* Use prefix toggle */}
              <Field orientation="horizontal">
                <Checkbox
                  id="client-use-prefix"
                  checked={usePrefix}
                  onCheckedChange={(checked) => setUsePrefix(checked === true)}
                />
                <FieldLabel htmlFor="client-use-prefix" className="font-normal text-muted-foreground">
                  Use prefix instead of full name in task lists
                </FieldLabel>
              </Field>

              {/* Planner colour */}
              {color ? (
                <Field>
                  <FieldLabel htmlFor="client-color">Color</FieldLabel>
                  <ColorSwatchPicker
                    id="client-color"
                    labelled
                    value={color}
                    onChange={setColor}
                    colors={CLIENT_COLOR_NAMES}
                  />
                  <FieldDescription>Shown on the Planner. New clients get one automatically.</FieldDescription>
                </Field>
              ) : null}

              {isEdit ? (
                <Field orientation="horizontal">
                  <FieldContent>
                    <FieldLabel htmlFor="client-no-automatic-email">No automatic emails</FieldLabel>
                    <FieldDescription id="client-no-automatic-email-hint">Workflows send nothing to this client.</FieldDescription>
                  </FieldContent>
                  <Switch id="client-no-automatic-email" aria-describedby="client-no-automatic-email-hint" checked={noAutomaticEmail} onCheckedChange={setNoAutomaticEmail} />
                </Field>
              ) : null}

              {/* Notes */}
              <Field>
                <FieldLabel htmlFor="client-notes">Notes</FieldLabel>
                <Textarea
                  id="client-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Internal notes about this client..."
                  rows={3}
                />
              </Field>
            </div>

            {/* ── Divider ──────────────────────────────── */}
            <Separator orientation="vertical" className="mx-0 hidden h-auto sm:block" />
            <Separator className="sm:hidden" />

            {/* ── Right column: Billing ────────────────── */}
            <div className="flex flex-1 flex-col gap-6 sm:pl-8">
              <p className="text-xs font-medium text-muted-foreground">
                Billing
              </p>

              {/* Company Name — 100% */}
              <Field>
                <FieldLabel htmlFor="billing-name">Company name</FieldLabel>
                <Input
                  id="billing-name"
                  value={billingName}
                  onChange={(e) => setBillingName(e.target.value)}
                  placeholder="e.g. Acme Corporation Kft."
                />
              </Field>

              {/* Billing Email — 100% */}
              <Field>
                <FieldLabel htmlFor="billing-email">Billing email</FieldLabel>
                <Input
                  id="billing-email"
                  type="email"
                  value={billingEmail}
                  onChange={(e) => setBillingEmail(e.target.value)}
                  placeholder="billing@example.com"
                />
              </Field>

              {/* Tax ID — 100% */}
              <Field>
                <FieldLabel htmlFor="tax-id">Tax ID</FieldLabel>
                <Input
                  id="tax-id"
                  value={taxId}
                  onChange={(e) => setTaxId(e.target.value)}
                  placeholder="e.g. HU12345678"
                />
              </Field>

              {/* Country + Zip Code — 50/50 */}
              <div className="grid grid-cols-2 gap-4">
                <Field>
                  <FieldLabel htmlFor="billing-country">Country</FieldLabel>
                  <Input
                    id="billing-country"
                    value={billingCountry}
                    onChange={(e) => setBillingCountry(e.target.value)}
                    placeholder="e.g. Hungary"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="billing-zip">Zip code</FieldLabel>
                  <Input
                    id="billing-zip"
                    value={billingZip}
                    onChange={(e) => setBillingZip(e.target.value)}
                    placeholder="e.g. 1011"
                  />
                </Field>
              </div>

              {/* City — 100% */}
              <Field>
                <FieldLabel htmlFor="billing-city">City</FieldLabel>
                <Input
                  id="billing-city"
                  value={billingCity}
                  onChange={(e) => setBillingCity(e.target.value)}
                  placeholder="e.g. Budapest"
                />
              </Field>

              {/* Street Address — 100% */}
              <Field>
                <FieldLabel htmlFor="billing-street">Street address</FieldLabel>
                <Input
                  id="billing-street"
                  value={billingStreet}
                  onChange={(e) => setBillingStreet(e.target.value)}
                  placeholder="e.g. Fő utca 1."
                />
              </Field>

              {/* Address Line 2 — 100% */}
              <Field>
                <FieldLabel htmlFor="billing-street2">Address line 2</FieldLabel>
                <Input
                  id="billing-street2"
                  value={billingStreet2}
                  onChange={(e) => setBillingStreet2(e.target.value)}
                  placeholder="Floor, suite, unit (optional)"
                />
              </Field>
            </div>
          </div>

          {error && <p className="mt-4 text-sm text-destructive">{error}</p>}

          <FormModalFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={submitting}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!name.trim() || submitting}>
              {submitting ? "Saving..." : isEdit ? "Save changes" : "Create client"}
            </Button>
          </FormModalFooter>
        </form>
    </FormModal>
  )
}
