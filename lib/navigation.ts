import type { ComponentType } from "react"
import {
  BillingNavIcon,
  CalendarNavIcon,
  ClientsNavIcon,
  ClockNavIcon,
  DashboardNavIcon,
  DocumentNavIcon,
  MyTasksNavIcon,
  ProjectsNavIcon,
  SettingsNavIcon,
  TasksNavIcon,
  TrashNavIcon,
  WorkdayNavIcon,
  WorkflowsNavIcon,
} from "@/components/icons/nav-icons"

export type NavItem = {
  title: string
  url: string
  /** The in-house Linear-style set (U1); any `currentColor` SVG component fits. */
  icon: ComponentType<{ className?: string }>
  adminOnly?: boolean
  /** Pages with an address of their own that belong to this item. */
  owns?: string[]
}

/** Whether a page belongs to a sidebar item. */
export function isNavItemActive(item: NavItem, pathname: string): boolean {
  return [item.url, ...(item.owns ?? [])].some((url) => pathname === url || pathname.startsWith(`${url}/`))
}

export type NavGroup = {
  label: string
  items: NavItem[]
}

// ─── Single source of truth for sidebar navigation & breadcrumbs ─────────────
// When adding a new module:
//   1. Add a NavGroup here (or add to an existing group)
//   2. Create the page at app/(dashboard)/<url>/page.tsx
//   3. That's it — sidebar, breadcrumbs, and active states all update automatically.

export const navigation: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { title: "Dashboard", url: "/dashboard", icon: DashboardNavIcon },
    ],
  },
  {
    label: "Work",
    items: [
      { title: "My Tasks", url: "/my-tasks", icon: MyTasksNavIcon },
      { title: "Tasks", url: "/tasks", icon: TasksNavIcon },
      { title: "Docs", url: "/docs", icon: DocumentNavIcon },
    ],
  },
  {
    label: "Manage",
    items: [
      { title: "Clients", url: "/clients", icon: ClientsNavIcon, adminOnly: true },
      { title: "Projects", url: "/projects", icon: ProjectsNavIcon, adminOnly: true },
    ],
  },
  {
    label: "Insights",
    items: [
      { title: "Workday", url: "/workday", icon: WorkdayNavIcon },
      { title: "Planner", url: "/planner", icon: CalendarNavIcon },
    ],
  },
  {
    label: "Finance",
    items: [
      { title: "Billing", url: "/billing", icon: BillingNavIcon, adminOnly: true, owns: ["/invoices"] },
      { title: "My Time", url: "/my-time", icon: ClockNavIcon },
    ],
  },
  {
    label: "System",
    items: [
      { title: "Workflows", url: "/workflows", icon: WorkflowsNavIcon, adminOnly: true },
      { title: "Settings", url: "/settings", icon: SettingsNavIcon, adminOnly: true },
      { title: "Trash", url: "/trash", icon: TrashNavIcon },
    ],
  },
]

// Re-export admin route patterns — canonical list lives in lib/route-access.ts
export { adminRoutePatterns as adminOnlyPatterns } from "@/lib/route-access"

// Pages outside the sidebar (reached from the user menu).
const userMenuRouteLabels: Record<string, string> = {
  "/connected-apps": "Connected apps",
}

// Derived from navigation — used by breadcrumbs in dashboard layout
export const routeLabels: Record<string, string> = {
  ...Object.fromEntries(
    navigation.flatMap((group) =>
      group.items.map((item) => [item.url, item.title])
    )
  ),
  ...userMenuRouteLabels,
}
