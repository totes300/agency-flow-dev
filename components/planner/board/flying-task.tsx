/** The name of what is held, at the pointer, while it is over neither a day nor a person. */
export function FlyingTask({ title, flyRef }: { title: string; flyRef: (element: HTMLElement | null) => void }) {
  return (
    <div
      ref={flyRef}
      aria-hidden
      className="surface-raised pointer-events-none fixed top-0 left-0 z-60 w-60 truncate rounded-md bg-popover px-2.5 py-1.75 text-ui font-medium shadow-md ring-1 ring-border"
    >
      {title}
    </div>
  )
}
