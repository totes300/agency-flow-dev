"use client"

import * as React from "react"

import { cn } from "@/lib/utils"
import { play } from "@/lib/motion"
import { ChevronDownNavIcon } from "@/components/icons/nav-icons"
import { Input } from "@/components/ui/input"

/**
 * A 48px field with its label inside: the label stands where the text will be
 * and moves up once there is something to read. For the setup of a workspace,
 * where one question fills the page; other forms use `Field` with `Input`.
 *
 * - `FloatingField`: a line of text
 * - `FloatingAmountField` (floating-amount-field.tsx): a number
 * - `FloatingFieldButton`: opens a panel, the trigger of a `Popover`
 *
 * The label moves for a field that is focused or filled, also by the browser
 * before React hears of it (`:autofill`).
 */

const FRAME = cn(
  "group/floating relative flex h-12 w-full items-stretch rounded-lg border border-connector bg-card text-left outline-none",
  "transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none",
  "pointer-fine:not-focus-within:not-data-invalid:not-aria-expanded:hover:border-subtle-foreground",
  "focus-within:border-primary focus-within:shadow-[0_0_0_1px_var(--primary),0_0_0_5px_color-mix(in_oklab,var(--primary)_13%,transparent)]",
  "aria-expanded:border-primary aria-expanded:shadow-[0_0_0_1px_var(--primary),0_0_0_5px_color-mix(in_oklab,var(--primary)_13%,transparent)]",
  "data-invalid:border-destructive data-invalid:focus-within:shadow-[0_0_0_1px_var(--destructive),0_0_0_5px_color-mix(in_oklab,var(--destructive)_11%,transparent)]",
)

const LABEL = cn(
  "pointer-events-none absolute top-3.25 left-3.5 origin-top-left text-line leading-5 whitespace-nowrap text-muted-foreground",
  "transition-[transform,color] duration-180 ease-snap motion-reduce:duration-0",
  "group-[:is(:focus-within,[data-filled],:has(:autofill))]/floating:-translate-y-2",
  "group-[:is(:focus-within,[data-filled],:has(:autofill))]/floating:scale-80",
  "group-data-invalid/floating:text-destructive",
)

/** The text of a field sits under its label. 16px on small screens, or iOS zooms in. */
const TEXT = "pt-4.75 pb-1.25 text-line leading-5.5 max-[921px]:text-base"

/** Moves a field sideways and back: this was not accepted. */
export function shakeField(element: Element | null) {
  const field = element?.closest("[data-slot=floating-field]") ?? element
  if (!field) return
  const frames = [0, -5, 4, -3, 2, 0].map((x) => ({ transform: `translateX(${x}px)` }))
  void play(field, frames, { duration: 280, easing: "snap" })
}

/** The bordered box around any control that should look like these fields. */
export function FloatingFieldFrame({
  invalid,
  filled,
  className,
  ...props
}: React.ComponentProps<"div"> & { invalid?: boolean; filled?: boolean }) {
  return (
    <div
      data-slot="floating-field"
      data-invalid={invalid || undefined}
      data-filled={filled || undefined}
      className={cn(FRAME, "cursor-text", className)}
      {...props}
    />
  )
}

export const messageId = (id: string) => `${id}-message`

/** Help under a field, or what is wrong with it. It opens in place and is announced when it changes. */
export function FloatingFieldMessage({ id, error, help }: { id: string; error?: string | null; help?: string | null }) {
  const text = error || help || null
  // Kept while it closes, so the line does not empty before it is gone.
  const [shown, setShown] = React.useState({ text, isError: !!error })
  if (text && (text !== shown.text || !!error !== shown.isError)) setShown({ text, isError: !!error })

  return (
    <div
      data-open={text ? "" : undefined}
      className="grid grid-rows-[0fr] opacity-0 transition-[grid-template-rows,opacity] duration-180 ease-snap motion-reduce:transition-none data-open:grid-rows-[1fr] data-open:opacity-100"
    >
      <div id={messageId(id)} aria-live="polite" className="min-h-0 overflow-hidden">
        {shown.text ? (
          <p
            aria-hidden={!text}
            data-invalid={shown.isError || undefined}
            className="px-0.5 pt-1.5 text-xs leading-4.25 text-pretty text-muted-foreground data-invalid:text-destructive"
          >
            {shown.text}
          </p>
        ) : null}
      </div>
    </div>
  )
}

/** A tick that is drawn when it appears. */
export function DrawnTick({ shown, className }: { shown: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-shown={shown || undefined}
      className={cn("group/tick size-4 text-success opacity-0 transition-opacity duration-120 data-shown:opacity-100", className)}
    >
      <path
        pathLength="1"
        strokeDasharray="1"
        d="m3.75 8.4 2.9 2.9 5.6-6.2"
        className="[stroke-dashoffset:1] transition-[stroke-dashoffset] delay-40 duration-240 ease-snap group-data-shown/tick:[stroke-dashoffset:0] motion-reduce:transition-none"
      />
    </svg>
  )
}

export type FloatingFieldProps = Omit<React.ComponentProps<typeof Input>, "id" | "value" | "onChange" | "prefix" | "size"> & {
  id: string
  label: React.ReactNode
  value: string
  onValueChange: (value: string) => void
  /** A currency sign, in front of the value. */
  prefix?: string
  /** What the value counts, at the end of the field. */
  unit?: React.ReactNode
  help?: string
  error?: string
  /** Nothing wrong with it: a tick shows while the field is not being edited. */
  good?: boolean
  /** The value was filled in for somebody, not typed: the field lights up when it changes. */
  suggested?: boolean
}

export function FloatingField({
  id,
  label,
  value,
  onValueChange,
  prefix,
  unit,
  help,
  error,
  good = false,
  suggested = false,
  placeholder,
  className,
  onFocus,
  onBlur,
  ...props
}: FloatingFieldProps) {
  const frame = React.useRef<HTMLDivElement>(null)
  const [isFocused, setFocused] = React.useState(false)
  const hasTick = good && !isFocused && !error

  const lastValue = React.useRef(value)
  React.useEffect(() => {
    const changed = lastValue.current !== value
    lastValue.current = value
    if (!changed || !suggested || !frame.current || frame.current.contains(document.activeElement)) return
    const from = "color-mix(in oklab, var(--primary) 12%, var(--card))"
    void play(frame.current, [{ backgroundColor: from }, { backgroundColor: "var(--card)" }], { duration: 600, easing: "snap" })
  }, [value, suggested])

  function change(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const typed = input.value
    const afterCaret = typed.length - (input.selectionStart ?? typed.length)
    onValueChange(typed)
    // The owner may store another text (capitals only, digits only). React then writes it
    // into the input, which throws the caret to the end: put it back where somebody is typing.
    queueMicrotask(() => {
      if (input.value === typed || document.activeElement !== input) return
      const at = Math.max(0, input.value.length - afterCaret)
      input.setSelectionRange(at, at)
    })
  }

  return (
    <div className="min-w-0">
      <FloatingFieldFrame
        ref={frame}
        invalid={!!error}
        filled={value !== ""}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return
          event.currentTarget.querySelector("input")?.focus()
        }}
      >
        {prefix ? (
          <span
            aria-hidden="true"
            className={cn(
              TEXT,
              "pointer-events-none shrink-0 pl-3.5 text-muted-foreground opacity-0 transition-opacity duration-150",
              "group-[:is(:focus-within,[data-filled],:has(:autofill))]/floating:opacity-100",
            )}
          >
            {prefix}
          </span>
        ) : null}
        <Input
          id={id}
          variant="ghost"
          inputSize="inherit"
          value={value}
          onChange={change}
          onFocus={(event) => {
            setFocused(true)
            onFocus?.(event)
          }}
          onBlur={(event) => {
            setFocused(false)
            onBlur?.(event)
          }}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || help ? messageId(id) : undefined}
          className={cn(
            TEXT,
            "flex-1 rounded-lg px-3.5 text-ellipsis aria-invalid:text-foreground",
            "placeholder:text-subtle-foreground placeholder:opacity-0 placeholder:transition-opacity placeholder:duration-150 focus:placeholder:opacity-100",
            prefix && "pl-1.25",
            unit && "max-[921px]:pr-1",
            hasTick && "pr-9",
            className,
          )}
          {...props}
        />
        <label
          htmlFor={id}
          className={cn(LABEL, "group-focus-within/floating:not-group-data-invalid/floating:text-primary")}
        >
          {label}
        </label>
        {unit ? (
          <span
            aria-hidden="true"
            className={cn(
              "pointer-events-none shrink-0 pt-4.75 pr-3.5 pb-1.25 text-ui leading-5.5 whitespace-nowrap text-muted-foreground max-[921px]:pr-3",
              // Empty, it stands in line with the label.
              "-translate-y-1.5 transition-transform duration-180 ease-snap motion-reduce:duration-0",
              "group-[:is(:focus-within,[data-filled],:has(:autofill))]/floating:translate-y-0",
            )}
          >
            {unit}
          </span>
        ) : null}
        <DrawnTick shown={hasTick} className="pointer-events-none absolute top-4 right-3.5" />
      </FloatingFieldFrame>
      <FloatingFieldMessage id={id} error={error} help={help} />
    </div>
  )
}

export type FloatingFieldButtonProps = Omit<React.ComponentProps<"button">, "id" | "value"> & {
  id: string
  label: string
  /** What is chosen now. Another one comes in from below. */
  valueKey: string
  /** In place of the chevron. */
  icon?: React.ReactNode
  error?: string
}

/** A field that opens a panel. Use it as the trigger of a `Popover`. */
export function FloatingFieldButton({ id, label, valueKey, icon, error, className, children, ...props }: FloatingFieldButtonProps) {
  const text = React.useRef<HTMLSpanElement>(null)
  const lastKey = React.useRef(valueKey)
  React.useEffect(() => {
    if (lastKey.current === valueKey) return
    lastKey.current = valueKey
    const frames = [{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }]
    if (text.current) void play(text.current, frames, { duration: 180, easing: "snap" })
  }, [valueKey])

  return (
    <button
      id={id}
      type="button"
      aria-labelledby={`${id}-label ${id}-value`}
      aria-describedby={error ? messageId(id) : undefined}
      {...props}
      data-slot="floating-field"
      data-filled=""
      data-invalid={error ? "" : undefined}
      className={cn(FRAME, "cursor-pointer", className)}
    >
      <span id={`${id}-label`} className={cn(LABEL, "group-aria-expanded/floating:text-primary")}>
        {label}
      </span>
      <span
        ref={text}
        id={`${id}-value`}
        className={cn(TEXT, "flex min-w-0 flex-1 items-baseline gap-1.75 pr-8.5 pl-3.5 whitespace-nowrap")}
      >
        {children}
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-3.75 right-3 text-muted-foreground transition-transform duration-180 ease-snap group-aria-expanded/floating:text-primary motion-reduce:duration-0",
          !icon && "group-aria-expanded/floating:rotate-180",
        )}
      >
        {icon ?? <ChevronDownNavIcon />}
      </span>
    </button>
  )
}
