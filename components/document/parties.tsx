"use client"

import { useState } from "react"

import { CompanyDetailsDialog } from "@/components/invoices/company-details-dialog"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type PartyInfo = {
  name?: string
  address?: string
  taxId?: string
  email?: string
  phone?: string
  // Client-specific structured address
  street?: string
  street2?: string
  city?: string
  zip?: string
  country?: string
}

function AddressLine({ value, placeholder }: { value?: string; placeholder: string }) {
  return <p className={cn("text-ui", !value && "text-muted-foreground")}>{value || placeholder}</p>
}

function PartyBlock({ label, info }: { label: string; info: PartyInfo }) {
  const hasAddress = info.address || info.street || info.city || info.zip || info.country
  const addressDisplay = info.street
    ? [info.street, info.street2, [info.city, info.zip].filter(Boolean).join(" "), info.country]
        .filter(Boolean)
        .join(", ")
    : info.address

  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-xs text-muted-foreground">{label}</h2>
      <div className="font-medium">
        <AddressLine value={info.name} placeholder="No name set" />
      </div>
      <AddressLine value={hasAddress ? addressDisplay : undefined} placeholder="No address set" />
      {info.taxId && <p className="text-ui text-muted-foreground">{info.taxId}</p>}
      {info.email && <p className="text-ui text-muted-foreground">{info.email}</p>}
      {info.phone && <p className="text-ui text-muted-foreground">{info.phone}</p>}
    </div>
  )
}

/**
 * From / Bill to block at the top of an invoice.
 * Brand info on the left, client billing info on the right.
 */
export function DocumentParties({
  brand,
  client,
}: {
  brand: { brandName?: string; brandAddress?: string; brandTaxId?: string; brandEmail?: string; brandPhone?: string } | null
  client: { name: string; billingName?: string; billingEmail?: string; billingStreet?: string; billingStreet2?: string; billingCity?: string; billingZip?: string; billingCountry?: string; taxId?: string } | null
}) {
  return (
    <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5">
        <PartyBlock
          label="From"
          info={{
            name: brand?.brandName,
            address: brand?.brandAddress,
            taxId: brand?.brandTaxId,
            email: brand?.brandEmail,
            phone: brand?.brandPhone,
          }}
        />
        {/* Fix-path for the "No name set" placeholder: without a seller
            name the invoice can't be marked as invoiced (server gate), so
            the fix opens right here instead of bouncing to Settings.
            Hidden in print — it's chrome, not document content. */}
        {!brand?.brandName && <AddCompanyDetailsAction />}
      </div>
      <PartyBlock
        label="Bill to"
        info={{
          name: client?.billingName ?? client?.name,
          street: client?.billingStreet,
          street2: client?.billingStreet2,
          city: client?.billingCity,
          zip: client?.billingZip,
          country: client?.billingCountry,
          taxId: client?.taxId,
          email: client?.billingEmail,
        }}
      />
    </div>
  )
}

function AddCompanyDetailsAction() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant="link" size="inline" className="self-start print:hidden" onClick={() => setOpen(true)}>
        Add company details
      </Button>
      <CompanyDetailsDialog open={open} onOpenChange={setOpen} />
    </>
  )
}
