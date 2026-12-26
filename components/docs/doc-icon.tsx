import { AudioLinesIcon, MailIcon } from "lucide-react"
import { DocumentNavIcon } from "@/components/icons/nav-icons"

/** A page, a call or an email: the one thing a page's icon tells. */
export function DocIcon({ source, className }: { source?: string | null; className?: string }) {
  const Icon = source === "gmail" ? MailIcon : source ? AudioLinesIcon : DocumentNavIcon
  return <Icon className={className ?? "size-4 shrink-0 text-muted-foreground"} aria-hidden />
}
