"use client"

import { createContext, useContext } from "react"
import type { OnboardingPreviewProps } from "@/components/onboarding/types"
import { RunningNumber } from "@/components/onboarding/preview/running-number"
import { cn } from "@/lib/utils"

export type PreviewField = NonNullable<OnboardingPreviewProps["field"]>

/** The field being edited; everything it changes in the window is marked. */
export const EditedFieldContext = createContext<OnboardingPreviewProps["field"]>(null)

const DASH = "–"

/** What somebody entered, or what stands there until they do. */
export function Value({
  of,
  text,
  placeholder = DASH,
  running = false,
  className,
}: {
  /** The field this comes from; absent = no field changes it. */
  of?: PreviewField
  text: string | null
  placeholder?: string
  /** The number runs to its new value. */
  running?: boolean
  className?: string
}) {
  const editedField = useContext(EditedFieldContext)
  const filled = text !== null && text !== ""
  const edited = filled && of !== undefined && of === editedField
  return (
    <span
      data-field={of}
      data-edited={edited || undefined}
      className={cn(
        "rounded-xs box-decoration-clone transition-[background-color,box-shadow] duration-150",
        !filled && "text-subtle-foreground",
        edited && "bg-primary/16 ring-3 ring-primary/16",
        className,
      )}
    >
      {!filled ? placeholder : running ? <RunningNumber text={text} /> : text}
    </span>
  )
}
