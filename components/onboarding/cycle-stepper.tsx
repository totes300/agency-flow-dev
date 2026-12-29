"use client"

import { useRef, type ReactNode } from "react"
import { MinusIcon } from "lucide-react"
import { PlusNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { shakeField } from "@/components/ui/floating-field"
import { play } from "@/lib/motion"
import { MAX_CYCLE, MIN_CYCLE } from "@/lib/onboarding/form"

const KEYS: Record<string, (value: number) => number> = {
  ArrowUp: (value) => value + 1,
  ArrowRight: (value) => value + 1,
  ArrowDown: (value) => value - 1,
  ArrowLeft: (value) => value - 1,
  Home: () => MIN_CYCLE,
  End: () => MAX_CYCLE,
}

/** How many months of hours are settled together: the arrow keys on the number, or the buttons beside it. */
export function CycleStepper({
  labelledBy,
  describedBy,
  value,
  onChange,
}: {
  labelledBy: string
  describedBy?: string
  value: number
  onChange: (value: number) => void
}) {
  const text = useRef<HTMLSpanElement>(null)

  function change(to: number) {
    const next = Math.min(MAX_CYCLE, Math.max(MIN_CYCLE, to))
    if (next === value) return shakeField(text.current)
    onChange(next)
    if (!text.current) return
    const from = `translateY(${next > value ? 9 : -9}px)`
    void play(text.current, [{ opacity: 0, transform: from }, { opacity: 1, transform: "none" }], { duration: 160, easing: "snap" })
  }

  return (
    <div className="flex h-8.5 shrink-0 items-center rounded-lg bg-muted px-0.75 select-none has-[[role=spinbutton]:focus-visible]:ring-2 has-[[role=spinbutton]:focus-visible]:ring-ring/40 pointer-coarse:h-11.5">
      <StepButton label="One month less" atLimit={value <= MIN_CYCLE} onClick={() => change(value - 1)}>
        <MinusIcon />
      </StepButton>
      <span
        role="spinbutton"
        tabIndex={0}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-invalid={describedBy ? true : undefined}
        aria-valuemin={MIN_CYCLE}
        aria-valuemax={MAX_CYCLE}
        aria-valuenow={value}
        aria-valuetext={`${value} months`}
        className="w-19.5 overflow-hidden text-center font-medium tabular-nums outline-none"
        onKeyDown={(event) => {
          if (event.key === "Enter") return event.currentTarget.closest("form")?.requestSubmit()
          const to = KEYS[event.key]
          if (!to) return
          event.preventDefault()
          change(to(value))
        }}
      >
        <span ref={text} className="block">{`${value} months`}</span>
      </span>
      <StepButton label="One month more" atLimit={value >= MAX_CYCLE} onClick={() => change(value + 1)}>
        <PlusNavIcon />
      </StepButton>
    </div>
  )
}

/** For the mouse and a finger; the keyboard has the number itself. */
function StepButton({
  label,
  atLimit,
  onClick,
  children,
}: {
  label: string
  atLimit: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Button
      type="button"
      variant="quiet"
      size="icon-sm"
      tabIndex={-1}
      aria-label={label}
      aria-disabled={atLimit || undefined}
      className="w-8 hover:bg-card aria-disabled:opacity-35 pointer-coarse:size-11"
      onClick={onClick}
    >
      {children}
    </Button>
  )
}
