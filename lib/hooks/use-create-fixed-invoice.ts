"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { invoiceHref } from "@/components/billing/period-actions"
import { toastError } from "@/lib/toast-helpers"

/** Drafts the next installment of a fixed fee and opens it; an existing draft opens instead. */
export function useCreateFixedInvoice(projectId: Id<"projects">, from: string) {
  const router = useRouter()
  const createFixedInvoice = useMutation(api.billingInvoices.createFixedInvoice)
  const [creating, setCreating] = useState(false)
  async function create() {
    setCreating(true)
    try {
      const { invoiceId } = await createFixedInvoice({ projectId })
      router.push(invoiceHref(invoiceId, from))
    } catch (err) {
      const data = err instanceof ConvexError ? (err.data as { code?: string; invoiceId?: Id<"invoices"> }) : null
      if (data?.code === "DRAFT_EXISTS" && data.invoiceId) router.push(invoiceHref(data.invoiceId, from))
      else toastError(err, "Couldn't create the invoice")
    } finally {
      setCreating(false)
    }
  }
  return { create, creating }
}
