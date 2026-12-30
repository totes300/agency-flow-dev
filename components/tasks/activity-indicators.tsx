"use client"

/** Inline 13px sub-task progress ring: muted while running, green once every sub-task is done. */
export function InlineSubtaskRing({ done, total }: { done: number; total: number }) {
  if (total === 0) return null
  const circumference = 2 * Math.PI * 6
  const isComplete = done >= total

  return (
    <svg width={13} height={13} viewBox="0 0 16 16" className="block shrink-0" aria-hidden="true">
      <circle cx={8} cy={8} r={6} fill="none" className="stroke-subtle-foreground" strokeWidth={1} />
      {done > 0 ? (
        <circle
          cx={8} cy={8} r={6}
          fill="none"
          className={isComplete ? "stroke-success" : "stroke-muted-foreground"}
          strokeWidth={1.75}
          strokeDasharray={circumference}
          strokeDashoffset={isComplete ? 0 : circumference * (1 - done / total)}
          strokeLinecap="round"
          transform="rotate(-90 8 8)"
        />
      ) : null}
    </svg>
  )
}
