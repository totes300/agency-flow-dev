import { TodayJournalSkeleton } from "@/components/my-tasks/today-skeleton"
import { TaskViewSkeleton } from "@/components/task-view/task-view-skeleton"

export default function MyTasksLoading() {
  // My Tasks opens on Today.
  return (
    <TaskViewSkeleton>
      <TodayJournalSkeleton />
    </TaskViewSkeleton>
  )
}
