import { ExternalLinkIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

/** Opens an email in the viewer's own Gmail, beside its date. Nothing for one that did not come from Gmail. */
export function GmailLink({ href }: { href: string | null | undefined }) {
  if (!href) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* Relative: above the button that covers the line of an email. */}
        <Button asChild variant="quiet" size="icon-xs" className="relative -mr-1 -ml-0.75">
          <a href={href} target="_blank" rel="noopener noreferrer" aria-label="Open in Gmail">
            <ExternalLinkIcon aria-hidden />
          </a>
        </Button>
      </TooltipTrigger>
      <TooltipContent>Open in Gmail</TooltipContent>
    </Tooltip>
  )
}
