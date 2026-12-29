"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useQuery } from "convex/react"
import { useConvexAuth } from "convex/react"
import { api } from "@/convex/_generated/api"
import { isNavItemActive, type NavGroup } from "@/lib/navigation"
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { CountBadge } from "@/components/ui/count-badge"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { useToday } from "@/lib/hooks/use-today"

/**
 * My Tasks: the caller's open tasks planned for today (§5.4 — today's
 * `planSegments` for the user, a small range), on the shared sidebar badge.
 */
function MyTasksBadge() {
  const { isAuthenticated } = useConvexAuth()
  const today = useToday()
  // A failure (e.g. a deployment without tasks/today) hides the badge, never the sidebar.
  const { data: count } = useOptionalQuery(api.tasks.today.badgeCount, isAuthenticated ? { today } : "skip")
  if (!count) return null
  return <CountBadge count={count} aria-label={`${count} ${count === 1 ? "task" : "tasks"} planned for today`} />
}

/** Billing: rows on its To do list — the same number the page's tab shows. */
function BillingBadge() {
  const { isAuthenticated } = useConvexAuth()
  const count = useQuery(api.billingViews.getToDoCount, isAuthenticated ? {} : "skip")
  if (!count) return null
  return <CountBadge count={count} aria-label={`${count} to do in Billing`} />
}

/** Workflows: emails that wait for somebody's OK, as on the page's tab. */
function WorkflowsBadge() {
  const { isAuthenticated } = useConvexAuth()
  const { data: count } = useOptionalQuery(api.workflowMessages.countAsking, isAuthenticated ? {} : "skip")
  if (!count) return null
  return <CountBadge count={count} aria-label={`${count} ${count === 1 ? "email waits" : "emails wait"} for an OK`} />
}

export function NavMain({
  groups,
  isAdmin,
}: {
  groups: NavGroup[]
  isAdmin: boolean
}) {
  const pathname = usePathname()

  return (
    <>
      {groups.map((group) => {
        const visibleItems = group.items.filter(
          (item) => !item.adminOnly || isAdmin
        )
        if (visibleItems.length === 0) return null

        return (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarMenu>
              {visibleItems.map((item) => (
                <SidebarMenuItem key={item.url}>
                  <SidebarMenuButton
                    asChild
                    isActive={isNavItemActive(item, pathname)}
                    tooltip={item.title}
                  >
                    <Link href={item.url}>
                      <item.icon />
                      <span>{item.title}</span>
                      {item.url === "/my-tasks" && <MyTasksBadge />}
                      {item.url === "/billing" && <BillingBadge />}
                      {item.url === "/workflows" && <WorkflowsBadge />}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        )
      })}
    </>
  )
}
