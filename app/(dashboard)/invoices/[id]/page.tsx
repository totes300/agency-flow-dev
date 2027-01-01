"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useConvexAuth, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { BillingEmptyPage } from "@/components/billing/empty-page"
import { RailLayout } from "@/components/billing/rail"
import { InvoiceDocument, type InvoiceDetail } from "@/components/invoices/invoice-document"
import { useInvoiceRail } from "@/components/invoices/invoice-rail"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatInvoiceNumber } from "@/lib/format"
import { useBreadcrumbTitle } from "@/lib/hooks/use-breadcrumb-title"

/** /invoices/[id]: one invoice. `id` is its number ("INV-035") or its document id; `?from` is where Back returns. */
export default function InvoicePage() {
  const { isAuthenticated } = useConvexAuth()
  const identifier = useParams().id as string
  const searchParams = useSearchParams()
  const router = useRouter()
  const data = useQuery(api.invoices.getInvoice, isAuthenticated ? { identifier } : "skip")

  // A path inside the app only; browsers drop tabs and line breaks, so "/<tab>/host" would leave it.
  const from = searchParams.get("from")
  const backHref = from && /^\/(?![/\\])[^\t\n\r]*$/.test(from) ? from : "/billing?view=invoices"

  const number = data?.invoice.number
  useBreadcrumbTitle(data ? (number != null ? formatInvoiceNumber(data.invoice.prefix, number) : "Draft") : null)

  const printRequested = searchParams.get("print") === "1"
  const loaded = Boolean(data)
  useEffect(() => {
    if (!printRequested || !loaded) return
    const timeout = window.setTimeout(() => window.print(), 250)
    return () => window.clearTimeout(timeout)
  }, [loaded, printRequested])

  // An invoice that was open and is gone was deleted: go back to where it was opened from.
  const [openedId, setOpenedId] = useState<string | null>(null)
  if (data && openedId !== identifier) setOpenedId(identifier)
  const deleted = data === null && openedId === identifier
  useEffect(() => {
    if (deleted) router.replace(backHref)
  }, [deleted, router, backHref])

  if (data === undefined || deleted) return <InvoiceSkeleton />
  if (data === null) {
    return (
      <BillingEmptyPage
        art="tornPage"
        title="Invoice not found"
        description="It was deleted, or the link is wrong."
        action={
          <Button variant="outline" asChild>
            <Link href={backHref}>Back</Link>
          </Button>
        }
      />
    )
  }
  return <Invoice data={data} />
}

function Invoice({ data }: { data: InvoiceDetail }) {
  const { rail, button, dialogs } = useInvoiceRail(data)
  return (
    <>
      <RailLayout paper rail={rail} action={button}>
        <div className="px-3 py-6 sm:px-6 sm:py-8 print:p-0">
          <InvoiceDocument data={data} />
        </div>
      </RailLayout>
      {dialogs}
    </>
  )
}

function InvoiceSkeleton() {
  return (
    <div data-full-bleed aria-busy="true" aria-label="Loading the invoice" className="flex flex-1 border-t border-border-subtle">
      <div className="flex-1 bg-muted px-6 py-8">
        <Skeleton className="mx-auto h-120 max-w-180 bg-card" />
      </div>
      <div className="hidden w-80 flex-col gap-3 border-l border-border-subtle px-5 pt-5 lg:flex">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-9 w-36" />
        <Skeleton className="h-8 w-full" />
      </div>
    </div>
  )
}
