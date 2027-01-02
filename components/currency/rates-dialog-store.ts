"use client"

import { useSyncExternalStore } from "react"

import type { Currency } from "@/convex/lib/constants"

/**
 * The rates of a currency, opened from anywhere, also from a toast whose form is
 * closed and whose page is left. `RatesDialogHost` in the dashboard layout shows it.
 */
type Shown = { currency: Currency | null; orgId: string | undefined; open: boolean }

const CLOSED: Shown = { currency: null, orgId: undefined, open: false }
let dialog = CLOSED
/** The workspace on screen; the host keeps it. */
let activeOrgId: string | undefined
const listeners = new Set<() => void>()

function change(next: Shown) {
  dialog = next
  for (const listener of listeners) listener()
}

export const ratesOrgId = (): string | undefined => activeOrgId

/** Another workspace came on screen: the rates of the one before must not open or come back there. */
export function setRatesOrgId(orgId: string | undefined): void {
  if (orgId === activeOrgId) return
  activeOrgId = orgId
  change(CLOSED)
}

/** `orgId`: the workspace it is about, when that was known before the press. Does nothing in another one. */
export function openRatesDialog(currency: Currency, orgId = activeOrgId): void {
  if (orgId === activeOrgId) change({ currency, orgId, open: true })
}
/** The currency stays, for the moment the dialog fades out. */
export const closeRatesDialog = (): void => change({ ...dialog, open: false })

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useRatesDialog = (): Shown => useSyncExternalStore(subscribe, () => dialog, () => CLOSED)
