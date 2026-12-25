"use client"

import type { ReactNode } from "react"
import { useState } from "react"
import Link from "next/link"
import { DownloadIcon, FileTextIcon, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { downloadCsv } from "@/lib/download"
import { runExportWithToast, type WorksheetExportResult } from "@/lib/worksheet-toast"
import { cn } from "@/lib/utils"

/**
 * A billing page with a decision column: the content on the left, the total
 * and the one action on the right. On a narrow screen the column comes first
 * and the action stays in a bar at the bottom.
 */
export function RailLayout({
  header,
  children,
  rail,
  action,
  paper = false,
}: {
  header?: ReactNode
  children: ReactNode
  rail: ReactNode
  /** The primary action again, for the bar at the bottom of a narrow screen. */
  action?: ReactNode
  /** Grey ground for a document. */
  paper?: boolean
}) {
  return (
    <div
      data-full-bleed
      className="grid min-w-0 flex-1 border-t border-border-subtle max-lg:content-start lg:grid-cols-[minmax(0,1fr)_280px] lg:grid-rows-[auto_1fr] xl:grid-cols-[minmax(0,1fr)_320px] print:block print:border-0"
    >
      {header ? <header className="min-w-0 border-b border-border-subtle px-4 pt-4 pb-3 md:px-6 print:hidden">{header}</header> : null}
      <aside
        className="min-w-0 border-border-subtle max-lg:border-b lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:border-l print:hidden"
      >
        <div className="px-4 py-5 md:px-6 lg:sticky lg:top-0 lg:px-5">{rail}</div>
      </aside>
      <div className={cn("min-w-0 lg:col-start-1", !header && "lg:row-span-2 lg:row-start-1", paper && "bg-muted print:bg-transparent")}>
        {children}
      </div>
      {action ? (
        <div className="sticky bottom-0 z-10 border-t border-border-subtle bg-background px-4 py-3 lg:hidden print:hidden">{action}</div>
      ) : null}
    </div>
  )
}

/** The number a decision is about. */
export function RailTotal({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div>
      {label ? <p className="text-ui text-muted-foreground">{label}</p> : null}
      <p className="mt-0.5 text-3xl leading-9 font-semibold tracking-tight tabular-nums">{children}</p>
    </div>
  )
}

/** A quiet sentence under the action: what it does, or what it waits for. */
export function RailHint({ children }: { children: ReactNode }) {
  return <p className="mt-2 text-xs leading-4.5 text-muted-foreground">{children}</p>
}

/** Sections below the action, divided by hairlines. */
export function RailSections({ children }: { children: ReactNode }) {
  return (
    <div className="mt-5 flex flex-col gap-4 [&>section]:border-t [&>section]:border-border-subtle [&>section]:pt-4">{children}</div>
  )
}

// ─── Section pieces ──────────────────────────────────────────────────────────

export function RailSection({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={className}>
      <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  )
}

export function Lines({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("text-ui leading-5", className)}>{children}</dl>
}

export function Line({ label, children, total = false }: { label: ReactNode; children: ReactNode; total?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4 py-1", total && "mt-1 border-t border-border-subtle pt-2 font-medium")}>
      <dt className={cn(!total && "text-muted-foreground")}>{label}</dt>
      <dd className="min-w-0 truncate text-right tabular-nums">{children}</dd>
    </div>
  )
}

const FILE_ROW = "-mx-2 w-[calc(100%+1rem)] justify-start px-2 font-normal"

export function FileLink({ href, label, kind }: { href: string; label: string; kind: string }) {
  return (
    <Button asChild variant="ghost" size="sm" className={FILE_ROW}>
      <Link href={href}>
        <FileTextIcon data-icon="inline-start" className="text-muted-foreground" />
        {label}
        <span className="ml-auto text-xs text-muted-foreground">{kind}</span>
      </Link>
    </Button>
  )
}

export function FileButton({
  label,
  kind,
  icon: Icon = FileTextIcon,
  pending = false,
  onClick,
}: {
  label: string
  kind: string
  icon?: LucideIcon
  pending?: boolean
  onClick: () => void
}) {
  return (
    <Button type="button" variant="ghost" size="sm" className={FILE_ROW} disabled={pending} onClick={onClick}>
      {pending ? <Spinner data-icon="inline-start" /> : <Icon data-icon="inline-start" className="text-muted-foreground" />}
      {label}
      <span className="ml-auto text-xs text-muted-foreground">{kind}</span>
    </Button>
  )
}

/** Downloads the worksheet; the shared toast reports how it went. */
export function WorksheetFile({ run }: { run: () => Promise<WorksheetExportResult> }) {
  const [pending, setPending] = useState(false)
  async function download() {
    setPending(true)
    try {
      await runExportWithToast({ run, onResult: ({ csv, filename }) => downloadCsv(csv, filename) })
    } catch {
      // The toast already showed the error.
    } finally {
      setPending(false)
    }
  }
  return <FileButton label="Worksheet" kind="CSV" icon={DownloadIcon} pending={pending} onClick={() => void download()} />
}
