"use client"

import { useCallback } from "react"
import { useConvex } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"

/** Asks how many emails of a workflow wait for an OK, right before it is turned off or deleted. */
export function useAskingCount() {
  const convex = useConvex()
  return useCallback((workflowId: Id<"workflows">) => convex.query(api.workflowMessages.countOf, { workflowId }), [convex])
}
