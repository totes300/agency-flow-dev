"use client"

import { useEffect } from "react"
import { useOrganization } from "@clerk/nextjs"
import dynamic from "next/dynamic"

import { closeRatesDialog, setRatesOrgId, useRatesDialog } from "@/components/currency/rates-dialog-store"
import { useIsAdmin } from "@/lib/hooks/use-is-admin"

// Loaded, and anything asked of the server, only once it is opened.
const RatesDialog = dynamic(() => import("@/components/currency/rates-dialog").then((m) => m.RatesDialog))

/** The one dialog behind `openRatesDialog`: for admins, in the workspace it was opened in. */
export function RatesDialogHost() {
  const { currency, orgId, open } = useRatesDialog()
  const activeOrgId = useOrganization().organization?.id
  const isAdmin = useIsAdmin()
  useEffect(() => setRatesOrgId(activeOrgId), [activeOrgId])

  return currency && isAdmin && activeOrgId && orgId === activeOrgId ? (
    <RatesDialog currency={currency} open={open} onClose={closeRatesDialog} />
  ) : null
}
