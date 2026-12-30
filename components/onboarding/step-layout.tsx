import type { ComponentProps, ReactNode } from "react"
import { ChevronLeftNavIcon, PlusNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { STEP_COUNT } from "@/lib/onboarding/steps"
import { cn } from "@/lib/utils"

/** Each part of a step moves in from the side the step comes from (`--from`, set by the page). */
const ENTER = "animate-in fade-in-0 fill-mode-backwards ease-snap [--tw-animation-duration:260ms] [--tw-enter-translate-x:var(--from)] motion-reduce:animate-none"
const ENTER_CHILDREN = cn(
  "*:animate-in *:fade-in-0 *:fill-mode-backwards *:ease-snap *:[--tw-animation-duration:260ms] *:[--tw-enter-translate-x:var(--from)] motion-reduce:*:animate-none",
  "*:nth-1:[--tw-animation-delay:30ms] *:nth-2:[--tw-animation-delay:60ms] *:nth-3:[--tw-animation-delay:90ms] *:nth-[n+4]:[--tw-animation-delay:120ms]",
)

export function StepHeading({ step, title, children }: { step?: number; title: string; children?: ReactNode }) {
  return (
    <>
      <h1 tabIndex={-1} className={cn(ENTER, "text-2xl font-semibold tracking-tight text-balance wrap-anywhere outline-none")}>
        {step ? <span className="sr-only">{`Step ${step} of ${STEP_COUNT}: `}</span> : null}
        {title}
      </h1>
      {children ? <p className={cn(ENTER, "mt-1.5 text-pretty text-muted-foreground wrap-anywhere")}>{children}</p> : null}
    </>
  )
}

export function StepBody({ children }: { children: ReactNode }) {
  return <div className={cn(ENTER_CHILDREN, "mt-6 flex flex-col gap-3.5")}>{children}</div>
}

/** Two fields beside each other, their messages under each. */
export function FieldPair({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("grid grid-cols-2 items-start gap-3", className)}>{children}</div>
}

export function StepHelp({ className, children }: { className?: string; children: ReactNode }) {
  return <p className={cn("text-xs leading-4.25 text-pretty text-muted-foreground wrap-anywhere", className)}>{children}</p>
}

export function PrimaryButton({
  busy = false,
  busyLabel,
  children,
}: {
  busy?: boolean
  busyLabel?: string
  children: ReactNode
}) {
  return (
    // Not `disabled` while it works: that would drop the focus. The page ignores a second press.
    <Button type="submit" size="lg" aria-busy={busy || undefined} className={cn("relative h-11 min-w-0 flex-1 border-0 text-line font-medium shadow-xs hover:bg-primary-strong", busy && "pointer-events-none")}>
      <span className={cn("truncate transition-opacity duration-120", busy && "opacity-0")}>{children}</span>
      {busy ? (
        <span className="absolute inset-0 grid place-items-center">
          <Spinner aria-label={busyLabel} className="size-4.5" />
        </span>
      ) : null}
    </Button>
  )
}

/** The way on, the way back, and what went wrong on the way. */
export function StepActions({
  onBack,
  error,
  waiting = false,
  children,
}: {
  onBack?: () => void
  error?: string | null
  /** What is being saved waits for the connection. */
  waiting?: boolean
  children: ReactNode
}) {
  return (
    <div className="mt-1.5 flex flex-col gap-2">
      <div className="flex gap-2">
        {onBack ? (
          <Button variant="outline" aria-label="Back" className="group/back size-11 border-connector" onClick={onBack} type="button">
            <ChevronLeftNavIcon className="transition-transform duration-160 ease-snap group-hover/back:-translate-x-0.5 motion-reduce:transition-none" />
          </Button>
        ) : null}
        {children}
      </div>
      <p role="alert" className="px-0.5 text-xs leading-4.25 text-destructive empty:hidden">
        {error}
      </p>
      <p role="status" className="px-0.5 text-xs leading-4.25 text-muted-foreground empty:hidden">
        {waiting ? "No connection. Keep this page open: it is saved once you are back online." : null}
      </p>
    </div>
  )
}

export function SkipButton({ busy = false, onClick }: { busy?: boolean; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="link-quiet"
      size="lg"
      aria-busy={busy || undefined}
      className="-mt-2 -mb-1.5 h-9 self-center font-normal text-muted-foreground hover:text-foreground hover:no-underline pointer-coarse:-my-2.5 pointer-coarse:h-11"
      onClick={onClick}
    >
      {busy ? <Spinner aria-label="Saving the workspace" /> : null}
      Skip for now
    </Button>
  )
}

/** "+ Add a contact": something optional that opens in this place. */
export function AddButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      className="group/add relative gap-1.5 pr-2.75 pl-1.75 text-ui text-primary hover:bg-primary/10 hover:text-primary pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1.5 pointer-coarse:after:inset-x-0"
      onClick={onClick}
    >
      <PlusNavIcon className="transition-transform duration-200 ease-snap group-hover/add:rotate-90 motion-reduce:transition-none" />
      {children}
    </Button>
  )
}

/** A quiet word that does something, as large as the text around it. */
export function TextButton({ className, ...props }: Omit<ComponentProps<typeof Button>, "variant" | "size" | "type">) {
  return (
    <Button
      {...props}
      type="button"
      variant="link-quiet"
      size="inline"
      className={cn(
        "shrink-0 text-xs leading-4.25 font-normal text-muted-foreground hover:text-foreground hover:no-underline pointer-coarse:-my-2 pointer-coarse:py-2",
        className,
      )}
    />
  )
}
