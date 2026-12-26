"use client"

import { Fragment, useContext } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Skeleton } from "@/components/ui/skeleton"
import { routeLabels } from "@/lib/navigation"
import { BreadcrumbTitleContext } from "@/lib/hooks/use-breadcrumb-title"

export function DashboardBreadcrumb() {
  const pathname = usePathname()
  const { title: dynamicTitle, parents } = useContext(BreadcrumbTitleContext)

  const segments = pathname.split("/").filter(Boolean)

  // For simple routes like /clients, /tasks, etc.
  if (segments.length <= 1) {
    const pageLabel = routeLabels[pathname] ?? segments[segments.length - 1]
    return (
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbPage>{pageLabel}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    )
  }

  // For nested routes like /clients/[id]
  // Invoices have no list page of their own: they live in Billing.
  const inInvoices = segments[0] === "invoices"
  const parentPath = inInvoices ? "/billing?view=invoices" : `/${segments[0]}`
  const parentLabel = routeLabels[inInvoices ? "/billing" : parentPath] ?? segments[0]

  const steps = parents ?? [{ label: parentLabel, href: parentPath }]

  // Title resolution priority:
  //   1. Dynamic title set by the detail page via useBreadcrumbTitle()
  //   2. Static label from navigation.ts (e.g. nested static pages)
  //   3. Skeleton — we are on a dynamic detail page whose query has not
  //      resolved yet, OR has resolved to null. We never want to show the
  //      raw URL segment because that would be a Convex doc ID, an invoice
  //      number, or a slug — at best ugly, at worst (Convex IDs) hostile UX.
  const currentLabel = dynamicTitle ?? routeLabels[pathname] ?? null

  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        {steps.map((step, i) => (
          // On a phone only the last step fits beside the title.
          <Fragment key={step.href}>
            <BreadcrumbItem className={i < steps.length - 1 ? "hidden min-w-0 md:inline-flex" : "min-w-0"}>
              <BreadcrumbLink asChild>
                <Link href={step.href} className="truncate">
                  {step.label}
                </Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className={i < steps.length - 1 ? "hidden md:block" : undefined} />
          </Fragment>
        ))}
        <BreadcrumbItem className="min-w-0">
          {currentLabel === null ? (
            <Skeleton className="h-4 w-24" />
          ) : (
            <BreadcrumbPage className="truncate">{currentLabel}</BreadcrumbPage>
          )}
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  )
}
