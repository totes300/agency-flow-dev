import { isDateOnly, mailAddress } from "./mail"

/** Where an email opens in Gmail. */

const MINUTE_S = 60
const DAY_S = 24 * 3600

/** Gmail's own ids: 16 hex digits. Outlook's are long, and a Message-ID has an @. */
export const isGmailId = (id: string): boolean => /^[0-9a-f]{16}$/i.test(id)

/**
 * The email itself when `ownId`, its id in the viewer's mailbox, is known. Else
 * a search for its sender and minute: everybody has the same email under an id
 * of their own, and with somebody else's Gmail only shows the list of all mail.
 * Null when there is no address to search for.
 */
export function gmailUrl({ viewer, ownId, from, at }: { viewer: string; ownId?: string; from: string; at: number }): string | null {
  const mailbox = `https://mail.google.com/mail/?authuser=${encodeURIComponent(viewer)}`
  if (ownId) return `${mailbox}#all/${ownId}`
  const address = mailAddress(from)
  if (!address) return null
  const seconds = Math.floor(at / 1000)
  const around = isDateOnly(at) ? DAY_S : MINUTE_S
  const search = `from:${address} after:${seconds - around} before:${seconds + around}`
  return `${mailbox}#search/${encodeURIComponent(search).replaceAll("%20", "+")}`
}
