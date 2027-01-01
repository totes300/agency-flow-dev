"use client"

import { useMemo, useRef, useState } from "react"
import { EmptyState } from "@/components/empty-state"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsScroller, TabsTrigger } from "@/components/ui/tabs"
import type { Id } from "@/convex/_generated/dataModel"
import { usePlannerPanelFilters } from "@/lib/hooks/use-planner-panel-filters"
import { useUrlDebouncedParam } from "@/lib/hooks/use-url-debounced-param"
import { clientOptions, listedTasks, sideTasks } from "@/lib/planner-side"
import { cn } from "@/lib/utils"
import type { PlannerSideProps, PlanSideTab } from "../contract"
import { ClientFilter } from "./client-filter"
import { TaskComposer } from "./task-composer"
import { TaskList, TaskListSkeleton } from "./task-list"
import { TimeOffTab } from "./time-off-tab"

/**
 * The Planner's side panel (docs/mockups/planner-v3.html, `#panel`): what is
 * left to plan, every open task, and time off. The board owns the drag: rows
 * hand their press over, and a piece dropped here is unplanned there.
 */
export function PlannerSide({
  tab,
  onTabChange,
  tasks,
  plannedPreview,
  categoryIds,
  todayYmd,
  actions,
  onTaskPointerDown,
  draggedTaskId,
  dropToUnplan,
  onOpenTask,
  onShowOnBoard,
  composerNonce,
  onCloseComposer,
}: PlannerSideProps) {
  const [search, setSearch] = useUrlDebouncedParam("q")
  const { clientIds, setClientIds, order, setOrder } = usePlannerPanelFilters()
  const scrollRef = useRef<HTMLDivElement>(null)
  const [createdTaskId, setCreatedTaskId] = useState<Id<"tasks"> | null>(null)

  const openTasks = useMemo(
    () => sideTasks(tasks ?? [], { preview: plannedPreview, categoryIds }),
    [tasks, plannedPreview, categoryIds],
  )
  const toPlan = openTasks.filter((task) => task.toPlan)
  const clients = clientOptions(tasks ?? [], { counted: tab === "plan" ? toPlan : openTasks, selected: clientIds })
  // A link can carry a client that is gone; it must not empty the list.
  const activeClientIds = clients.filter((client) => clientIds.includes(client.id)).map((client) => client.id)
  const listed = listedTasks(openTasks, {
    toPlanOnly: tab === "plan",
    clientIds: activeClientIds,
    search,
    draggedTaskId,
  })
  const isNarrowed = search.trim() !== "" || activeClientIds.length > 0

  return (
    <aside
      aria-label="Tasks to plan"
      // On a narrow screen it lies over the board instead of squeezing it.
      className="surface-float relative mr-2 mb-2 ml-1 flex min-h-0 w-79 shrink-0 flex-col overflow-hidden rounded-xl max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-20"
    >
      <Tabs
        value={tab}
        onValueChange={(value) => onTabChange(value as PlanSideTab)}
        className="min-h-0 flex-1 gap-0"
      >
        <div className="flex items-center gap-1.5 p-2.5 pb-2">
          <TabsScroller value={tab} className="flex-1">
            <TabsList variant="pill" aria-label="Side panel">
              <TabsTrigger value="plan">
                To plan <TabCount loading={!tasks} count={toPlan.length} />
              </TabsTrigger>
              <TabsTrigger value="all">
                All <TabCount loading={!tasks} count={openTasks.length} />
              </TabsTrigger>
              <TabsTrigger value="off">Time off</TabsTrigger>
            </TabsList>
          </TabsScroller>
          {tab === "off" ? null : (
            <ClientFilter options={clients} selected={activeClientIds} onChange={setClientIds} />
          )}
        </div>
        {tab === "off" ? null : (
          <div className="px-2.5 pb-2">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !search) return
                event.preventDefault()
                setSearch("")
              }}
              placeholder="Search tasks or clients"
              aria-label="Search tasks or clients"
              inputSize="sm"
            />
          </div>
        )}
        {composerNonce > 0 ? (
          <TaskComposer
            nonce={composerNonce}
            workCategoryId={[...categoryIds][0] as Id<"workCategories"> | undefined}
            onCreated={(taskId) => {
              setCreatedTaskId(taskId)
              if (tab === "off") onTabChange("plan")
            }}
            onClose={onCloseComposer}
          />
        ) : null}
        <TabsContent key={tab} ref={scrollRef} value={tab} className="min-h-0 overflow-y-auto scrollbar-thin px-1.5 pb-3">
          {tab === "off" ? (
            <TimeOffTab todayYmd={todayYmd} actions={actions} onShowOnBoard={onShowOnBoard} />
          ) : !tasks ? (
            <TaskListSkeleton />
          ) : listed.length === 0 ? (
            <EmptyState
              art={isNarrowed ? "magnifier" : tab === "plan" ? "weekPlan" : "checklistDone"}
              size="sm"
              title={isNarrowed ? "No tasks match." : tab === "plan" ? "Everything is planned." : "No open tasks."}
              className="h-full"
            />
          ) : (
            <TaskList
              tasks={listed}
              order={order}
              onOrderChange={(next) => {
                setOrder(next)
                scrollRef.current?.scrollTo({ top: 0 })
              }}
              todayYmd={todayYmd}
              draggedTaskId={draggedTaskId}
              createdTaskId={createdTaskId}
              onTaskPointerDown={onTaskPointerDown}
              onOpenTask={onOpenTask}
            />
          )}
        </TabsContent>
      </Tabs>
      <UnplanDropZone active={dropToUnplan} />
    </aside>
  )
}

function TabCount({ loading, count }: { loading: boolean; count: number }) {
  return loading ? null : <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
}

/** Covers the panel while a piece from the board is held over it. */
function UnplanDropZone({ active }: { active: boolean }) {
  return (
    <div
      aria-hidden={!active}
      className={cn(
        "pointer-events-none absolute inset-0 z-2 grid place-items-center rounded-xl text-ui font-medium transition-opacity duration-100",
        active ? "opacity-100" : "opacity-0",
      )}
    >
      <div className="absolute inset-0 rounded-xl bg-card opacity-90 ring-2 ring-primary ring-inset" />
      <span className="relative">Drop here to unplan</span>
    </div>
  )
}
