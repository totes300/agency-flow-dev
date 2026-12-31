import { AudioLinesIcon, BookCheckIcon, MailIcon } from "lucide-react"
import { DocumentNavIcon } from "@/components/icons/nav-icons"
import { isMail } from "@/lib/docs/mail"

/** A page, a call, an email or the shelf of playbooks: the one thing a page's icon tells. */
export function DocIcon({ source, playbooks, className }: { source?: string | null; playbooks?: boolean; className?: string }) {
  const Icon = playbooks ? BookCheckIcon : isMail(source) ? MailIcon : source ? AudioLinesIcon : DocumentNavIcon
  return <Icon className={className ?? "size-4 shrink-0 text-muted-foreground"} aria-hidden />
}
