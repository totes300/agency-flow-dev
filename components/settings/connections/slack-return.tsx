"use client"

import { useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { useAction, useConvexAuth } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { Spinner } from "@/components/ui/spinner"
import { useBreadcrumbTitle } from "@/lib/hooks/use-breadcrumb-title"
import { extractErrorMessage } from "@/lib/toast-helpers"
import { settingsHref } from "@/lib/settings-links"

const FAILED = "Slack could not be connected"
/** Long enough to read: the page it is about is gone by then. */
const ERROR_MS = 12_000

/** Where Slack sends the admin back (`/settings/slack`). What it brought works once, so it is used once and taken out of the address. */
export function SlackReturn() {
  const router = useRouter()
  useBreadcrumbTitle("Slack")
  const { isAuthenticated } = useConvexAuth()
  const finish = useAction(api.connections.finishSlack)
  const isTaken = useRef(false)

  useEffect(() => {
    if (!isAuthenticated || isTaken.current) return
    isTaken.current = true
    const params = new URLSearchParams(window.location.search)
    const [code, state, refusal] = [params.get("code"), params.get("state"), params.get("error")]
    // A reload must not try it again.
    window.history.replaceState(null, "", window.location.pathname)

    const connect = async () => {
      if (refusal === "access_denied") toast("Nothing was connected", { description: "You cancelled it in Slack." })
      else if (refusal) toast.error(FAILED, { description: "Slack refused it. Try again.", duration: ERROR_MS })
      else if (code && state) {
        try {
          const result = await finish({ code, state })
          if (result.ok) toast.success("Slack is connected")
          else toast.error(FAILED, { description: result.error, duration: ERROR_MS })
        } catch (error) {
          toast.error(FAILED, { description: extractErrorMessage(error, "Try again."), duration: ERROR_MS })
        }
      }
      router.replace(settingsHref("integrations"))
    }
    void connect()
  }, [isAuthenticated, finish, router])

  return (
    <p role="status" className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
      <Spinner />
      Connecting Slack…
    </p>
  )
}
