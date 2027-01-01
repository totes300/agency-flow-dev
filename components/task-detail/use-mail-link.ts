import { useEffect, useMemo, useState } from "react"
import { useSearchParams } from "next/navigation"
import { LEGACY_DETAIL_PARAM, MAIL_PARAM, parseMailParam, type MailPlace } from "@/lib/task-detail"

/**
 * Email deep-link: when the URL carries `?mail=` (an inbox notice about a
 * client's email), `onLink` runs and the email is answered, to open the thread
 * at. The param is then taken off, so going back or stepping on does not lead
 * there again.
 */
export function useMailLink(taskId: string, onLink: () => void): MailPlace | null {
  const searchParams = useSearchParams()
  const value = searchParams.get(MAIL_PARAM)
  const mail = useMemo(() => (value ? parseMailParam(new URLSearchParams({ [MAIL_PARAM]: value })) : null), [value])
  const [linked, setLinked] = useState<{ taskId: string; mail: MailPlace } | null>(null)
  if (mail && mail !== linked?.mail) {
    setLinked({ taskId, mail })
    onLink()
  } else if (linked && linked.taskId !== taskId) setLinked(null)
  useEffect(() => {
    // An old link by id is about to be rewritten, or to lead on to the task's page: the email goes with it.
    if (!value || searchParams.has(LEGACY_DETAIL_PARAM)) return
    const url = new URL(window.location.href)
    url.searchParams.delete(MAIL_PARAM)
    window.history.replaceState(null, "", `${url.pathname}${url.search}`)
  }, [value, searchParams])
  return linked?.taskId === taskId ? linked.mail : null
}
