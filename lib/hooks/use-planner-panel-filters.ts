"use client"

import { useCallback, useMemo } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { DEFAULT_TASK_ORDER, isTaskOrder, type TaskOrder } from "@/lib/planner-side"

const CLIENTS_PARAM = "clients"
const ORDER_PARAM = "order"

const ID_PATTERN = /^[a-zA-Z0-9]+$/

function parseIds(token: string | null): string[] {
  return (token ?? "").split(",").filter((id) => ID_PATTERN.test(id))
}

/**
 * How the Planner's task list is narrowed and ordered, in the URL with the
 * defaults left out: a clean URL is every client, newest first. The tab and
 * the category filter belong to the page.
 */
export function usePlannerPanelFilters(): {
  clientIds: readonly string[]
  setClientIds: (ids: readonly string[]) => void
  order: TaskOrder
  setOrder: (order: TaskOrder) => void
} {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const clientsToken = searchParams.get(CLIENTS_PARAM)
  const clientIds = useMemo(() => parseIds(clientsToken), [clientsToken])
  const orderToken = searchParams.get(ORDER_PARAM)
  const order = isTaskOrder(orderToken) ? orderToken : DEFAULT_TASK_ORDER

  const write = useCallback(
    (key: string, value: string | null) => {
      const params = new URLSearchParams(searchParams.toString())
      if (value) params.set(key, value)
      else params.delete(key)
      const query = params.toString()
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
    },
    [searchParams, router, pathname],
  )

  const setClientIds = useCallback((ids: readonly string[]) => write(CLIENTS_PARAM, ids.join(",") || null), [write])
  const setOrder = useCallback(
    (next: TaskOrder) => write(ORDER_PARAM, next === DEFAULT_TASK_ORDER ? null : next),
    [write],
  )

  return { clientIds, setClientIds, order, setOrder }
}
