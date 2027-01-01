"use client"

import { useQuery } from "convex/react"
import { useConvexAuth } from "convex/react"
import { api } from "@/convex/_generated/api"
import { useOrgToday } from "@/lib/hooks/use-today"
import { TodaySummary } from "@/components/my-time/today-summary"
import { TodayEntries } from "@/components/my-time/today-entries"
import MyTimeLoading from "./loading"

export default function MyTimePage() {
  const { isAuthenticated } = useConvexAuth()
  const date = useOrgToday()
  const entries = useQuery(api.timeEntries.listToday, isAuthenticated && date ? { date } : "skip")

  if (entries === undefined) {
    return <MyTimeLoading />
  }

  const totalMinutes = entries.reduce((sum, e) => sum + e.durationMinutes, 0)

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col">
      <TodaySummary totalMinutes={totalMinutes} />
      <div className="mt-6 flex flex-1 flex-col">
        <TodayEntries entries={entries} />
      </div>
    </div>
  )
}
