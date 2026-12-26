"use client"

import { useCallback, useMemo } from "react"
import { useSearchParams } from "next/navigation"
import { DEFAULT_TASK_ORDER, isTaskOrder, type TaskOrder } from "@/lib/planner-side"
import { replaceQuery } from "./url-query"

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
  const searchParams = useSearchParams()

  const clientsToken = searchParams.get(CLIENTS_PARAM)
  const clientIds = useMemo(() => parseIds(clientsToken), [clientsToken])
  const orderToken = searchParams.get(ORDER_PARAM)
  const order = isTaskOrder(orderToken) ? orderToken : DEFAULT_TASK_ORDER

  const setClientIds = useCallback((ids: readonly string[]) => replaceQuery({ [CLIENTS_PARAM]: ids.join(",") }), [])
  const setOrder = useCallback(
    (next: TaskOrder) => replaceQuery({ [ORDER_PARAM]: next === DEFAULT_TASK_ORDER ? null : next }),
    [],
  )

  return { clientIds, setClientIds, order, setOrder }
}
