"use client"

import { Suspense } from "react"
import { parseAsStringLiteral, useQueryState } from "nuqs"
import dynamic from "next/dynamic"
import { PageHeader } from "@/components/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsScroller, TabsTrigger } from "@/components/ui/tabs"
import { SettingsGeneral } from "@/components/settings/settings-general"
import { SettingsCompanyDetails } from "@/components/settings/settings-company-details"
import { SettingsInvoicing } from "@/components/settings/settings-invoicing"
import { SettingsConnections } from "@/components/settings/connections/settings-connections"
import { SettingsIntegrations } from "@/components/settings/settings-integrations"
import { SETTINGS_TABS, type SettingsTab } from "@/lib/settings-links"
import SettingsLoading from "./loading"

// ─── Content-aware loading skeletons ────────────────────────────────────────────

function TeamSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-10 w-full rounded-xl" />
      <div className="flex flex-col gap-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 py-2">
            <Skeleton className="size-8 rounded-full" />
            <div className="flex flex-col gap-1">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-48" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function StatusesSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="flex flex-col">
          <Skeleton className="h-9 w-full rounded-md" />
          {Array.from({ length: 2 }).map((__, j) => (
            <div key={j} className="flex h-10 items-center gap-3 pl-6">
              <Skeleton className="size-3.5 rounded-full" />
              <Skeleton className="h-4 w-24" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function LabelsSkeleton() {
  return (
    <div className="flex flex-col">
      <div className="flex h-9 items-center justify-between">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-7 w-24" />
      </div>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="flex h-10 items-center gap-3 pl-6">
          <Skeleton className="size-2.5 rounded-full" />
          <Skeleton className="h-4 w-28" />
        </div>
      ))}
    </div>
  )
}

function DefaultRatesSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-4 w-72" />
      </div>
      {Array.from({ length: 3 }).map((_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  )
}

function UserRatesSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-5 w-48" />
      <Skeleton className="h-4 w-72" />
      <div className="flex flex-col gap-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 rounded-md border p-3">
            <Skeleton className="size-8 rounded-full" />
            <Skeleton className="h-4 w-32 flex-1" />
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-4 w-12" />
          </div>
        ))}
      </div>
    </div>
  )
}

function WorkCategoriesSkeleton() {
  return (
    <div>
      {/* Table header */}
      <div className="flex items-center border-b py-2">
        <div className="w-8" />
        <Skeleton className="h-3 w-12 flex-1" />
        <Skeleton className="h-3 w-8 mx-4" />
        <Skeleton className="h-3 w-6 mx-4" />
        <Skeleton className="h-3 w-16 mx-4" />
        <div className="w-16" />
      </div>
      {/* Table rows */}
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="flex items-center border-b border-border-subtle py-2.5">
          <div className="w-8 flex justify-center">
            <Skeleton className="size-3.5" />
          </div>
          <div className="flex-1">
            <Skeleton className="h-5 w-20 rounded-sm" />
          </div>
          <Skeleton className="h-4 w-6 mx-4" />
          <Skeleton className="h-4 w-6 mx-4" />
          <Skeleton className="h-4 w-8 mx-4" />
          <div className="w-16" />
        </div>
      ))}
    </div>
  )
}

// ─── Dynamic imports with content-aware fallbacks ───────────────────────────────

const SettingsTeam = dynamic(
  () =>
    import("@/components/settings/settings-team").then((m) => ({
      default: m.SettingsTeam,
    })),
  { loading: () => <TeamSkeleton /> },
)

const SettingsStatuses = dynamic(
  () =>
    import("@/components/settings/settings-statuses").then((m) => ({
      default: m.SettingsStatuses,
    })),
  { loading: () => <StatusesSkeleton /> },
)

const SettingsLabels = dynamic(
  () =>
    import("@/components/settings/settings-labels").then((m) => ({
      default: m.SettingsLabels,
    })),
  { loading: () => <LabelsSkeleton /> },
)

const SettingsWorkCategories = dynamic(
  () =>
    import("@/components/settings/settings-work-categories").then((m) => ({
      default: m.SettingsWorkCategories,
    })),
  { loading: () => <WorkCategoriesSkeleton /> },
)

const SettingsDefaultRates = dynamic(
  () =>
    import("@/components/settings/settings-default-rates").then((m) => ({
      default: m.SettingsDefaultRates,
    })),
  { loading: () => <DefaultRatesSkeleton /> },
)

const SettingsUserRates = dynamic(
  () =>
    import("@/components/settings/settings-user-rates").then((m) => ({
      default: m.SettingsUserRates,
    })),
  { loading: () => <UserRatesSkeleton /> },
)

const SettingsLayout = dynamic(
  () =>
    import("@/components/settings/settings-layout").then((m) => ({
      default: m.SettingsLayout,
    })),
  { loading: () => <Skeleton className="h-64 w-full rounded-xl" /> },
)

const SettingsWebhooks = dynamic(
  () =>
    import("@/components/settings/settings-webhooks").then((m) => ({
      default: m.SettingsWebhooks,
    })),
  { loading: () => <Skeleton className="h-51 w-full rounded-xl" /> },
)

const SettingsAgents = dynamic(
  () =>
    import("@/components/agents/settings-agents").then((m) => ({
      default: m.SettingsAgents,
    })),
  { loading: () => <Skeleton className="h-51 w-full rounded-xl" /> },
)

// ─── Page ───────────────────────────────────────────────────────────────────────

export default function SettingsPage() {
  // The tab lives in the URL, so the page renders below a Suspense boundary.
  return (
    <Suspense fallback={<SettingsLoading />}>
      <SettingsTabs />
    </Suspense>
  )
}

function SettingsTabs() {
  const [tab, setTab] = useQueryState("tab", parseAsStringLiteral(SETTINGS_TABS).withDefault("general"))

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6">
      <PageHeader title="Settings" description="Manage your organization and how the app looks for you." />

      <Tabs value={tab} onValueChange={(next) => void setTab(next as SettingsTab)} className="flex-1">
        <TabsScroller value={tab}>
          <TabsList variant="line" className="w-max min-w-full justify-start">
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="layout">Layout</TabsTrigger>
            <TabsTrigger value="team">Team</TabsTrigger>
            <TabsTrigger value="statuses">Statuses</TabsTrigger>
            <TabsTrigger value="labels">Labels</TabsTrigger>
            <TabsTrigger value="work-categories">Work categories</TabsTrigger>
            <TabsTrigger value="user-rates">User rates</TabsTrigger>
            <TabsTrigger value="integrations">Integrations</TabsTrigger>
            <TabsTrigger value="agents">Agents</TabsTrigger>
            <TabsTrigger value="webhooks">Webhooks</TabsTrigger>
          </TabsList>
        </TabsScroller>

        <TabsContent value="general" className="mt-6 flex flex-col gap-10">
          <SettingsGeneral />
          <div className="border-t pt-8">
            <SettingsCompanyDetails />
          </div>
          <div className="border-t pt-8">
            <SettingsInvoicing />
          </div>
        </TabsContent>

        <TabsContent value="layout" className="mt-6">
          <SettingsLayout />
        </TabsContent>

        <TabsContent value="team" className="mt-6">
          <SettingsTeam />
        </TabsContent>

        <TabsContent value="statuses" className="mt-6">
          <SettingsStatuses />
        </TabsContent>

        <TabsContent value="labels" className="mt-6">
          <SettingsLabels />
        </TabsContent>

        <TabsContent value="work-categories" className="mt-6">
          <SettingsWorkCategories />
        </TabsContent>

        <TabsContent value="user-rates" className="mt-6 flex flex-col gap-10">
          <SettingsDefaultRates />
          <div className="border-t pt-8">
            <SettingsUserRates />
          </div>
        </TabsContent>

        <TabsContent value="integrations" className="mt-6 flex flex-col gap-10">
          <SettingsConnections />
          <div className="border-t pt-8">
            <SettingsIntegrations />
          </div>
        </TabsContent>

        <TabsContent value="agents" className="mt-6">
          <SettingsAgents />
        </TabsContent>

        <TabsContent value="webhooks" className="mt-6">
          <SettingsWebhooks />
        </TabsContent>
      </Tabs>
    </div>
  )
}
