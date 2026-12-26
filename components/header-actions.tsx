"use client"

import { useContext, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { BreadcrumbTitleContext } from "@/lib/hooks/use-breadcrumb-title"

/** The right end of the dashboard header, filled by the open page. */
export function HeaderActionsSlot() {
  const { setActionsSlot } = useContext(BreadcrumbTitleContext)
  return <div ref={setActionsSlot} className="flex shrink-0 items-center gap-1 empty:hidden" />
}

/** Puts a page's own controls in the header, beside the breadcrumb. */
export function HeaderActions({ children }: { children: ReactNode }) {
  const { actionsSlot } = useContext(BreadcrumbTitleContext)
  return actionsSlot ? createPortal(children, actionsSlot) : null
}
