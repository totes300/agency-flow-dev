"use client"

import { useLayoutEffect, useRef } from "react"
import { play } from "@/lib/motion"
import { cn } from "@/lib/utils"

/**
 * A number that changes digit by digit: only what is new rolls in, the rest
 * stays put. Read out as one value.
 */
export function RollingDigits({ value, className }: { value: string; className?: string }) {
  const digitsRef = useRef<HTMLSpanElement>(null)
  const shown = useRef(value)

  useLayoutEffect(() => {
    const before = shown.current
    shown.current = value
    if (before === value || before === "") return
    // Compared from the right, so 9 → 10 keeps the units together.
    Array.from(digitsRef.current?.children ?? []).forEach((digit, i) => {
      if (before.at(i - value.length) === value[i] && value.length - i <= before.length) return
      void play(digit, [{ opacity: 0, transform: "translateY(5px)" }, { opacity: 1, transform: "none" }], {
        duration: 200,
        easing: "snap",
      })
    })
  }, [value])

  return (
    <span className={cn("tabular-nums", className)}>
      <span className="sr-only">{value}</span>
      <span ref={digitsRef} aria-hidden="true" className="inline-flex whitespace-pre">
        {Array.from(value, (digit, i) => (
          <span key={value.length - i}>{digit}</span>
        ))}
      </span>
    </span>
  )
}
