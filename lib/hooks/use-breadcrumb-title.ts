"use client"

import { createContext, useContext, useEffect, useState, useCallback } from "react"

export type BreadcrumbParent = { label: string; href: string }

type BreadcrumbTitleContextType = {
  title: string | null
  setTitle: (title: string | null) => void
  /** The steps before the title, when the address alone does not say them (Docs). */
  parents: readonly BreadcrumbParent[] | null
  setParents: (parents: readonly BreadcrumbParent[] | null) => void
  /** Where a page puts its own controls, at the right end of the header. */
  actionsSlot: HTMLElement | null
  setActionsSlot: (element: HTMLElement | null) => void
}

export const BreadcrumbTitleContext = createContext<BreadcrumbTitleContextType>({
  title: null,
  setTitle: () => {},
  parents: null,
  setParents: () => {},
  actionsSlot: null,
  setActionsSlot: () => {},
})

/**
 * Hook for detail pages to set a dynamic breadcrumb title.
 * Call with the entity name (e.g. client name) — the breadcrumb
 * component will pick it up via context.
 */
export function useBreadcrumbTitle(title: string | null) {
  const { setTitle } = useContext(BreadcrumbTitleContext)

  useEffect(() => {
    setTitle(title)
    return () => setTitle(null)
  }, [title, setTitle])
}

/** Names every step of the breadcrumb: the title and the links before it. */
export function useBreadcrumbTrail(parents: readonly BreadcrumbParent[] | null, title: string | null) {
  useBreadcrumbTitle(title)
  const { setParents } = useContext(BreadcrumbTitleContext)
  const key = JSON.stringify(parents)

  useEffect(() => {
    setParents(JSON.parse(key) as BreadcrumbParent[] | null)
    return () => setParents(null)
  }, [key, setParents])
}

/**
 * Hook for the breadcrumb provider to manage state.
 */
export function useBreadcrumbTitleState() {
  const [title, setTitleRaw] = useState<string | null>(null)
  const setTitle = useCallback((t: string | null) => setTitleRaw(t), [])
  const [parents, setParents] = useState<readonly BreadcrumbParent[] | null>(null)
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null)
  return { title, setTitle, parents, setParents, actionsSlot, setActionsSlot }
}
