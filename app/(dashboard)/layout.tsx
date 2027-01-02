import { SidebarInset, SidebarTrigger } from "@/components/ui/sidebar"
import { AppSidebar } from "@/components/app-sidebar"
import { RatesDialogHost } from "@/components/currency/rates-dialog-host"
import { InboxSidebar } from "@/components/inbox/inbox-sidebar"
import { InboxSidebarProvider } from "@/components/inbox/inbox-sidebar-context"
import { Separator } from "@/components/ui/separator"
import { DashboardBreadcrumb } from "@/components/dashboard-breadcrumb"
import { OnboardedPage, OnboardingGate } from "@/components/onboarding/onboarding-gate"
import { HeaderActionsSlot } from "@/components/header-actions"
import { BreadcrumbTitleProvider } from "@/components/breadcrumb-title-provider"
import { SearchProvider } from "@/components/search/search-provider"
import { TimerProvider } from "@/components/timer-provider"
import { HeaderTimer } from "@/components/timer/header-timer"
import { Toaster } from "@/components/ui/sonner"

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <>
      {/* A workspace that is not set up yet shows its setup instead of all this. */}
      <OnboardingGate>
        {/* InboxSidebarProvider renders SidebarProvider in controlled mode —
            it owns the inbox ⇄ nav-rail choreography */}
        <InboxSidebarProvider>
          <SearchProvider>
          <TimerProvider>
            {/* U1 shell (§11.6): the sidebar is the grey canvas; the page sits in
                one inset rounded panel. */}
            <AppSidebar variant="inset" />
            <InboxSidebar />
            {/* min-w-0: SidebarInset is a horizontal flex item; without it, a page
                whose content has a large intrinsic width (e.g. the Planner's day
                canvas) blocks shrinking and pushes the whole inset past the
                viewport instead of scrolling internally. */}
            {/* The panel is viewport-height and never moves: its header stays put
                and only the page area below scrolls (Linear-style), so the rounded
                corners and the grey canvas margin never scroll away. */}
            <SidebarInset className="min-h-0 min-w-0 overflow-hidden md:peer-data-[variant=inset]:shadow-none md:peer-data-[variant=inset]:ring-1 md:peer-data-[variant=inset]:ring-sidebar-border">
              <BreadcrumbTitleProvider>
                <header className="flex h-12 shrink-0 items-center gap-2">
                  <div className="flex min-w-0 items-center gap-2 px-4">
                    <SidebarTrigger className="-ml-1" />
                    <Separator
                      orientation="vertical"
                      className="mr-2 data-vertical:h-4 data-vertical:self-auto"
                    />
                    <DashboardBreadcrumb />
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-2 pr-3">
                    <HeaderActionsSlot />
                    <HeaderTimer />
                  </div>
                </header>
                {/* The page scroller — the one place a page scrolls; sticky
                    elements stick to its top. A full-bleed page (data-full-bleed)
                    fills the panel edge to edge instead of sitting in the page
                    padding; a fill page (data-fill, e.g. the task view, Planner) is
                    exactly the panel's height and scrolls its own regions. */}
                <div
                  data-slot="page-scroll"
                  className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain has-[[data-fill]]:overflow-hidden"
                >
                  <div className="flex flex-1 flex-col gap-4 px-4 pb-6 pt-6 md:px-12 has-[[data-full-bleed]]:p-0 md:has-[[data-full-bleed]]:p-0 has-[[data-fill]]:min-h-0">
                    <OnboardedPage>{children}</OnboardedPage>
                  </div>
                </div>
              </BreadcrumbTitleProvider>
            </SidebarInset>
          </TimerProvider>
          </SearchProvider>
        </InboxSidebarProvider>
        {/* Opened from a toast, so it outlives the form and the page the toast came from. */}
        <RatesDialogHost />
      </OnboardingGate>
      <Toaster />
    </>
  )
}
