"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

const DELAY_MS = 400

export type CardTipState = {
  pieceId: string
  /** The card's edges, and where the pointer came in. */
  left: number
  top: number
  height: number
}

/** A card shows everything it has to say: no tip needed. */
function saysItAll(card: HTMLElement): boolean {
  if (card.dataset.small !== undefined || card.querySelector("[data-late]")) return false
  return ![...card.querySelectorAll<HTMLElement>("[data-clip]")].some((text) => text.scrollWidth > text.clientWidth + 1)
}

/**
 * When the tip of a card shows: after a moment, or at once when going from one
 * card straight to the next.
 */
export function useCardTip() {
  const [tip, setTip] = useState<CardTipState | null>(null)
  const overRef = useRef<string | null>(null)
  const timerRef = useRef<number | undefined>(undefined)
  const isShownRef = useRef(false)
  const hiddenAtRef = useRef(-Infinity)

  const hide = useCallback(() => {
    window.clearTimeout(timerRef.current)
    overRef.current = null
    if (!isShownRef.current) return
    isShownRef.current = false
    hiddenAtRef.current = performance.now()
    setTip(null)
  }, [])

  const hover = useCallback(
    (card: HTMLElement, x: number) => {
      const pieceId = card.dataset.piece
      if (!pieceId || overRef.current === pieceId) return
      hide()
      overRef.current = pieceId
      if (saysItAll(card)) return
      const show = () => {
        if (!card.isConnected) return
        const { top, height } = card.getBoundingClientRect()
        isShownRef.current = true
        setTip({ pieceId, left: x - 20, top, height })
      }
      timerRef.current = window.setTimeout(show, performance.now() - hiddenAtRef.current < DELAY_MS ? 0 : DELAY_MS)
    },
    [hide],
  )

  useEffect(() => () => window.clearTimeout(timerRef.current), [])
  return useMemo(() => ({ tip, hover, hide }), [tip, hover, hide])
}
