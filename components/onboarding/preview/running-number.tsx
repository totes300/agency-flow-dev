"use client"

import { useEffect, useState } from "react"
import { numberRun } from "@/lib/onboarding/preview-text"

const DURATION = 280

type Run = { from: string; to: string; progress: number }

const shownText = ({ from, to, progress }: Run) =>
  progress >= 1 ? to : (numberRun(from, to)?.(1 - (1 - progress) ** 4) ?? to)

const prefersReducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false

/**
 * A text whose number runs to its new value instead of jumping, when nothing
 * but the number changed. It answers typing, so unlike `play` (lib/motion.ts)
 * it also moves after a key.
 */
export function RunningNumber({ text }: { text: string }) {
  const [run, setRun] = useState<Run>({ from: text, to: text, progress: 1 })
  if (run.to !== text) {
    const from = shownText(run)
    setRun({ from, to: text, progress: numberRun(from, text) && !prefersReducedMotion() ? 0 : 1 })
  }

  const { to } = run
  const running = run.progress < 1
  useEffect(() => {
    if (!running) return
    let frame = 0
    let start: number | null = null
    const tick = (now: number) => {
      start ??= now
      const progress = Math.min(1, (now - start) / DURATION)
      setRun((current) => ({ ...current, progress }))
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [running, to])

  return shownText(run)
}
