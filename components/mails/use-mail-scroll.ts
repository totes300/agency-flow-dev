import { useCallback, useEffect, useRef, type RefObject } from "react"
import { scrollerOf } from "@/components/docs/editor/geometry"
import type { PickedHit } from "@/components/mails/use-mail-finder"

/** From the top of the panel to a picked email: the find field, and a little of the email before it. */
const ABOVE_PX = 110

/** Whoever pressed a hit pressed something that is gone: the keys go on from its email. Who steps with the field or its buttons stays there. */
function focusMail(mail: HTMLElement) {
  if (document.activeElement && document.activeElement !== document.body) return
  const target = mail.hasAttribute("tabindex") ? mail : mail.querySelector("button")
  target?.focus({ preventScroll: true })
}

/** Scrolls to the email a hit or link leads to, once its words are on the screen. Answers with what to call when they are. */
export function useScrollToMail(ref: RefObject<HTMLElement | null>, picked: PickedHit | null, linked: PickedHit | null) {
  const wanted = useRef<{ hit: PickedHit; isHit: boolean } | null>(null)

  const onTextShown = useCallback((messageId: string) => {
    if (wanted.current?.hit.messageId !== messageId) return
    const mail = ref.current?.querySelector<HTMLElement>(`[data-mail="${CSS.escape(messageId)}"]`)
    if (!mail?.querySelector("[data-mail-words]")) return
    const { isHit } = wanted.current
    wanted.current = null
    if (isHit) focusMail(mail)
    const scroller = scrollerOf(mail)
    const [view, box] = [scroller.getBoundingClientRect(), mail.getBoundingClientRect()]
    if (!isHit && box.top >= view.top && box.bottom <= view.bottom) return
    // Words far down in a long email are what somebody looks for, not where it starts.
    const word = isHit ? mail.querySelector("mark")?.getBoundingClientRect() : undefined
    const isFar = word && word.bottom - box.top > view.height - 2 * ABOVE_PX
    scroller.scrollTop += (isFar ? word.top - view.height / 3 : box.top - ABOVE_PX) - view.top
  }, [ref])

  useEffect(() => {
    if (!picked) return
    wanted.current = { hit: picked, isHit: true }
    onTextShown(picked.messageId)
  }, [picked, onTextShown])
  useEffect(() => {
    if (!linked) return
    wanted.current = { hit: linked, isHit: false }
    onTextShown(linked.messageId)
  }, [linked, onTextShown])
  return onTextShown
}

/** Hits come in at the top of the emails: whoever was further down is brought there. */
export function useListInSight(ref: RefObject<HTMLElement | null>, isListing: boolean) {
  useEffect(() => {
    const top = isListing ? ref.current : null
    if (!top) return
    const scroller = scrollerOf(top)
    const above = scroller.getBoundingClientRect().top - top.getBoundingClientRect().top
    if (above > 0) scroller.scrollTop -= above
  }, [ref, isListing])
}
