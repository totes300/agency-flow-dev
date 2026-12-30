"use client"

import { useRef, useState } from "react"
import { useOrganization } from "@clerk/nextjs"
import { inviteTeam } from "@/app/(dashboard)/invite-team"
import {
  addAddresses,
  inviteGroups,
  isSettled,
  memberLimit,
  outcomeText,
  wrongAddress,
  type MemberLimit,
} from "@/lib/onboarding/invites"
import type { InviteOutcome } from "@/lib/invitations"

const NOT_SENT = "The invitations could not be sent. Check your connection and try again."

/** The addresses in the field, what was sent, and how many people still fit. */
export function useInvitations() {
  const { organization } = useOrganization()
  const [draft, setDraft] = useState("")
  const [chips, setChips] = useState<string[]>([])
  const [invited, setInvited] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  /** One line for each address that did not get its invitation. */
  const [notes, setNotes] = useState<string[]>([])
  const [sending, setSending] = useState(false)
  const isSending = useRef(false)

  const count = organization ? organization.membersCount + organization.pendingInvitationsCount : 0
  // Taken once: Clerk's own numbers may or may not have the ones sent from here yet.
  const [before] = useState(count)
  const limit: MemberLimit = organization ? memberLimit(organization, before, invited.length) : null

  /** Puts what is typed or pasted into the field. False when somebody did not fit. */
  function add(text: string) {
    const next = addAddresses(text, { chips, invited, limit })
    setDraft("")
    setChips(next.chips)
    setError(next.tooMany ?? wrongAddress(next.chips))
    return { chips: next.chips, fits: next.tooMany === null }
  }

  function remove(address: string) {
    const rest = chips.filter((chip) => chip !== address)
    setChips(rest)
    setError(wrongAddress(rest))
  }

  /** Puts down what became of some addresses. True when each of them got an invitation. */
  function record(results: { email: string; outcome: InviteOutcome }[]) {
    const sent = results.filter(({ outcome }) => outcome === "invited").map(({ email }) => email)
    const settled = new Set(results.filter(({ outcome }) => isSettled(outcome)).map(({ email }) => email))
    const said = results.map(({ email, outcome }) => outcomeText(email, outcome)).filter((text) => text !== null)
    setInvited((current) => [...current, ...sent])
    // What was added or taken out meanwhile stays that way.
    setChips((current) => current.filter((address) => !settled.has(address)))
    setNotes((current) => [...current, ...said])
    return said.length === 0
  }

  /** Sends to everybody in the field. The answer says what the page should do next. */
  async function send(): Promise<"done" | "refused" | "left"> {
    if (isSending.current) return "left"
    const { chips: addresses, fits } = draft.trim() ? add(draft) : { chips, fits: true }
    if (addresses.length === 0) {
      setError("Enter an e-mail address")
      return "refused"
    }
    const wrong = wrongAddress(addresses)
    if (wrong || !fits) {
      if (wrong) setError(wrong)
      return "refused"
    }

    isSending.current = true
    setSending(true)
    setError(null)
    setNotes([])
    try {
      let everybody = true
      // One group after the other: when one fails, those before it are sent and the rest stay in the field.
      for (const group of inviteGroups(addresses)) {
        const answer = await inviteTeam(group)
        if (!answer.ok) {
          setError(answer.message)
          return "left"
        }
        if (!record(answer.results)) everybody = false
      }
      return everybody ? "done" : "left"
    } catch {
      setError(NOT_SENT)
      return "left"
    } finally {
      isSending.current = false
      setSending(false)
      void organization?.reload().catch(() => {})
    }
  }

  function type(text: string) {
    setDraft(text)
    if (error) setError(wrongAddress(chips))
  }

  return { draft, type, chips, invited, limit, error, notes, sending, add, remove, send }
}

export type Invitations = ReturnType<typeof useInvitations>
