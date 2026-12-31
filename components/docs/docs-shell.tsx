"use client"

import { useRef, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { HeaderActions } from "@/components/header-actions"
import { LibraryProvider, useLibrary } from "@/components/docs/library-provider"
import { LibraryTree } from "@/components/docs/library-tree"
import { PanelNavIcon } from "@/components/icons/nav-icons"
import { ListMemoryProvider } from "@/components/mails/list-memory"
import { PanelDropPreview } from "@/components/task-detail/panel-controls"
import { TaskDetailDrawer } from "@/components/task-detail/task-detail-drawer"
import { useTaskPanel } from "@/components/task-detail/use-task-panel"
import { useSearch } from "@/components/search/search-provider"
import { Button } from "@/components/ui/button"
import { useIsAdmin } from "@/lib/hooks/use-is-admin"
import { cn } from "@/lib/utils"

const NO_TASKS: string[] = []

/** Docs: the tree always on the left, the open page on the right. On a phone the tree is the first screen. */
export function DocsShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const docId = pathname.startsWith("/docs/in/") ? undefined : pathname.split("/")[2]
  return (
    <LibraryProvider currentDocId={docId}>
      <ListMemoryProvider>
        <Panes isStart={pathname === "/docs"}>{children}</Panes>
      </ListMemoryProvider>
    </LibraryProvider>
  )
}

function Panes({ isStart, children }: { isStart: boolean; children: ReactNode }) {
  const { treeHidden, setTreeHidden } = useLibrary()
  const search = useSearch()
  const isAdmin = useIsAdmin() ?? false
  const splitRef = useRef<HTMLDivElement>(null)
  const panel = useTaskPanel(splitRef, { enabled: true })

  return (
    <>
      <div data-full-bleed data-fill className="flex min-h-0 flex-1 border-t border-border-subtle">
        <aside
          className={cn(
            "min-h-0 shrink-0 overflow-y-auto overscroll-y-contain md:w-60 md:border-r md:border-border-subtle",
            isStart ? "w-full" : "hidden md:block",
            treeHidden && "md:hidden",
          )}
        >
          <LibraryTree onSearch={search.open} />
        </aside>
        <div
          ref={splitRef}
          style={panel.splitStyle}
          className={cn("relative flex min-w-0 flex-1", panel.dock === "bottom" && "flex-col", isStart && "max-md:hidden")}
        >
          <div className="relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain">{children}</div>
          {/* A task opened from a line, beside the page (docs/prd-docs.md §4). */}
          <TaskDetailDrawer taskIds={NO_TASKS} isAdmin={isAdmin} panel={panel} />
          <PanelDropPreview dock={panel.dropDock} />
        </div>
      </div>
      <HeaderActions>
        <Button
          variant="quiet"
          size="icon-sm"
          className="order-last hidden md:inline-flex"
          aria-label={treeHidden ? "Show the library" : "Hide the library"}
          title={treeHidden ? "Show the library" : "Hide the library"}
          aria-pressed={!treeHidden}
          onClick={() => setTreeHidden(!treeHidden)}
        >
          <PanelNavIcon />
        </Button>
      </HeaderActions>
    </>
  )
}
