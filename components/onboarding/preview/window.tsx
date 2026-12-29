import type { ReactNode } from "react"
import { BuildingIcon, ChevronsUpDownIcon } from "lucide-react"
import { InboxNavIcon, SearchNavIcon } from "@/components/icons/nav-icons"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { UserAvatar } from "@/components/user-avatar"
import { Value } from "@/components/onboarding/preview/value"
import { navigation, type NavItem } from "@/lib/navigation"
import { cn } from "@/lib/utils"

export type WindowProps = {
  companyName: string
  viewerName: string
  isAdmin: boolean
  /** The sidebar item the page belongs to. */
  page: string
  /** The open record; absent on a page of its own. */
  record?: string
  children: ReactNode
}

/** The app itself, as it stands in the window: sidebar, breadcrumb and one page. */
export function AppWindow({ companyName, viewerName, isAdmin, page, record, children }: WindowProps) {
  return (
    <div className="preview-window overflow-hidden bg-sidebar">
      <div className="preview-app flex text-sm text-foreground">
        <Sidebar companyName={companyName} viewerName={viewerName} isAdmin={isAdmin} page={page} />
        <div className="preview-sheet mt-2 flex min-w-0 flex-1 flex-col overflow-hidden bg-background ring-1 ring-sidebar-border">
          <div className="flex h-11 shrink-0 items-center border-b border-border-subtle px-5">
            <Breadcrumb className="min-w-0">
              <BreadcrumbList className="flex-nowrap">
                {record ? (
                  <>
                    <BreadcrumbItem>{page}</BreadcrumbItem>
                    <BreadcrumbSeparator />
                  </>
                ) : null}
                <BreadcrumbItem className="min-w-0">
                  <BreadcrumbPage className="truncate">{record ?? page}</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>
          {children}
        </div>
      </div>
    </div>
  )
}

/** `AppSidebar` without its queries and menus; the items are the app's own list. */
function Sidebar({ companyName, viewerName, isAdmin, page }: Omit<WindowProps, "record" | "children">) {
  const groups = navigation
    .map((group) => ({ ...group, items: group.items.filter((item) => isAdmin || !item.adminOnly) }))
    .filter((group) => group.items.length > 0)

  return (
    <div className="preview-sidebar flex w-61 shrink-0 flex-col p-2">
      <div className="mb-1 flex h-11 shrink-0 items-center gap-1.75 px-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground">
          <BuildingIcon className="size-3.5" />
        </span>
        <span className="-m-0.75 min-w-0 flex-1 truncate p-0.75 font-medium">
          <Value of="companyName" text={companyName} placeholder="Your company" />
        </span>
        <ChevronsUpDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
      </div>
      <SidebarItem icon={InboxNavIcon} title="Inbox" />
      <SidebarItem icon={SearchNavIcon} title="Search" />
      <div className="mx-2 my-1.5 border-t border-sidebar-border" />
      <div className="min-h-0 flex-1 overflow-hidden">
        {groups.map((group) => (
          <div key={group.label} className="not-first:mt-2">
            <p className="px-2 text-xs leading-7 font-medium text-muted-foreground">{group.label}</p>
            {group.items.map((item) => (
              <SidebarItem key={item.url} icon={item.icon} title={item.title} active={item.title === page} />
            ))}
          </div>
        ))}
      </div>
      <div className="flex h-11 shrink-0 items-center gap-1.75 px-2">
        <UserAvatar name={viewerName} className="size-7" />
        <span className="min-w-0 flex-1 truncate font-medium">{viewerName}</span>
        <ChevronsUpDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
      </div>
    </div>
  )
}

function SidebarItem({ icon: Icon, title, active = false }: Pick<NavItem, "icon" | "title"> & { active?: boolean }) {
  return (
    <p className={cn("flex h-7.75 shrink-0 items-center gap-2 rounded-md px-2", active && "bg-sidebar-accent font-medium")}>
      <Icon className="size-4 shrink-0" />
      {title}
    </p>
  )
}
