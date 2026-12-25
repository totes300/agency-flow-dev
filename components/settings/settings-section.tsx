import type { ReactNode } from "react"

/** A part of the Settings page: title, what it is for, its one action on the right, then the content. */
export function SettingsSection({
  title,
  description,
  action,
  children,
}: {
  title: string
  description: ReactNode
  action?: ReactNode
  children?: ReactNode
}) {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex max-w-xl flex-col gap-0.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-ui text-muted-foreground">{description}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}
