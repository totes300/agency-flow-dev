"use client"

import { createContext, startTransition, useContext, useEffect, useState, type ReactNode } from "react"
import dynamic from "next/dynamic"
import { useRouter } from "next/navigation"
import { useOrganization, useUser } from "@clerk/nextjs"
import { useConvexAuth, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { AppMorph } from "@/components/onboarding/app-morph"
import { rememberFinished, useRememberedFinished } from "@/components/onboarding/finished-workspaces"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { clearDraft, draftKey } from "@/lib/onboarding/draft-key"

/** What is painted until it is known which page this is: the ground both have. The spinner is for a slow connection only. */
function Canvas() {
  return (
    <div className="flex min-h-svh items-center justify-center bg-sidebar">
      <div className="animate-in fade-in fill-mode-backwards delay-1000">
        <Spinner className="text-muted-foreground" />
      </div>
    </div>
  )
}

// Loaded only where it is shown: a finished workspace never downloads it.
const Onboarding = dynamic(() => import("@/components/onboarding/onboarding").then((m) => m.Onboarding), {
  ssr: false,
  loading: Canvas,
})
const AlmostThere = dynamic(() => import("@/components/onboarding/onboarding").then((m) => m.AlmostThere), {
  ssr: false,
  loading: Canvas,
})

const PageReadyContext = createContext(false)

/**
 * Decides between the setup of a new workspace and the app, around the whole
 * shell: the setup is a page of its own (docs/prd-onboarding.md, "The gate").
 * The shell mounts once the backend has answered. A workspace this browser has
 * seen finished, and a personal account, get it at once: its page waits
 * (`OnboardedPage`).
 */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const router = useRouter()
  const { isLoaded, organization, membership } = useOrganization()
  const { user } = useUser()
  const { isAuthenticated } = useConvexAuth()
  const organizationId = organization?.id
  const userId = user?.id

  const answer = useQuery(api.onboarding.status, isAuthenticated && organizationId ? {} : "skip")
  // After a switch the answer can still be about the organization somebody left.
  const finished = answer && answer.orgId === organizationId ? answer.finished : undefined
  const remembered = useRememberedFinished(userId, organizationId)
  useEffect(() => {
    if (!finished || !userId || !organizationId) return
    rememberFinished(userId, organizationId)
    // Finished here, in another tab or by another admin: an unfinished draft has no use left.
    clearDraft(draftKey(organizationId, userId))
  }, [finished, userId, organizationId])

  // Saving makes `finished` true while the setup still has its last screen to show.
  const [heldFor, setHeldFor] = useState<string | null>(null)
  if (isLoaded && heldFor !== null && heldFor !== organizationId) setHeldFor(null)

  if (!isLoaded) return <Canvas />

  if (organization) {
    if (!user) return <Canvas />
    const isHeld = heldFor === organization.id
    const isApp = !isHeld && (finished ?? remembered)
    if (!isApp) {
      if (!isHeld && (finished === undefined || !membership)) return <Canvas />
      const who = {
        organization: { id: organization.id, name: organization.name },
        person: { id: user.id, name: user.fullName ?? user.primaryEmailAddress?.emailAddress ?? "User" },
      }
      if (!isHeld && membership?.role !== "org:admin") return <AlmostThere {...who} />
      return (
        <Onboarding
          key={organization.id}
          {...who}
          // A late answer about a workspace somebody left must not let go of the one they are in.
          onHold={(held) => setHeldFor((current) => (held ? organization.id : current === organization.id ? null : current))}
          onLeave={(path) =>
            // One transition: the page they came in on never shows on the way.
            startTransition(() => {
              router.push(path)
              setHeldFor(null)
            })
          }
        />
      )
    }
  }

  // A personal account has no setup, and no organization to ask about.
  return (
    <PageReadyContext value={organization ? finished === true : isAuthenticated}>
      <AppMorph>{children}</AppMorph>
    </PageReadyContext>
  )
}

/** The page inside the shell. It waits for the backend: pages read their data without checking again. */
export function OnboardedPage({ children }: { children: ReactNode }) {
  if (useContext(PageReadyContext)) return <>{children}</>
  return (
    <div className="flex flex-1 flex-col gap-4">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  )
}
