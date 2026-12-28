"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import { docHref } from "@/lib/docs/places"
import { toastError } from "@/lib/toast-helpers"

/** Opens Playbooks for the first time, which makes the page and its first playbooks. */
export function useStartPlaybooks() {
  const router = useRouter()
  const start = useMutation(api.playbooks.start)
  const [starting, startTransition] = useTransition()
  const open = () =>
    startTransition(async () => {
      try {
        const docId = await start({})
        startTransition(() => router.push(docHref(docId)))
      } catch (error) {
        toastError(error, "Playbooks could not be opened")
      }
    })
  return { open, starting }
}
