"use client"

import { useState, useRef, useEffect, useMemo } from "react"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import dynamic from "next/dynamic"
import { api } from "@/convex/_generated/api"
import {
  AssigneePicker,
  CategoryPicker,
  ProjectPicker,
  StatusPicker,
  projectPickerLabel,
} from "@/components/tasks/task-property-pickers"
import {
  Dialog,
  DialogFullscreenContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { peopleFirst } from "@/components/tasks/assignees"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Input } from "@/components/ui/input"
import { toast } from "sonner"
import { toastError } from "@/lib/toast-helpers"
import { AlignLeftIcon, XIcon } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"

// Same Tiptap editor used in task detail — keeps the description storage
// format (stringified ProseMirror JSON) identical across both write paths.
const TiptapEditor = dynamic(
  () => import("@/components/tasks/tiptap-editor").then((mod) => ({ default: mod.TiptapEditor })),
  {
    ssr: false,
    loading: () => <Skeleton className="h-20 rounded-lg" />,
  },
)

// A Tiptap doc counts as empty only if every top-level node is a textual block
// (paragraph/heading) with no inline content. Atom blocks like image, table,
// horizontalRule, or attachment are always "content" even with no `.content`
// array — without this, an image-only description would be silently dropped.
function isTiptapDocEmpty(doc: unknown): boolean {
  if (!doc || typeof doc !== "object") return true
  const content = (doc as { content?: Array<{ type?: string; content?: unknown[] }> }).content
  if (!content || content.length === 0) return true
  const TEXTUAL_BLOCKS = new Set(["paragraph", "heading"])
  return content.every((node) => {
    if (!node.type || !TEXTUAL_BLOCKS.has(node.type)) return false
    return !node.content || node.content.length === 0
  })
}

export type TaskFormDefaults = {
  title?: string
  /** The email and its words the task is made from: kept with it. */
  email?: { messageId: Id<"docMessages">; quote: string }
  statusId?: Id<"statuses">
  projectId?: Id<"projects">
  assigneeIds?: Id<"users">[]
}

export function TaskFormModal({
  open,
  onOpenChange,
  defaults,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Prefill applied each time the modal opens (e.g. "+" on a group header). */
  defaults?: TaskFormDefaults
  onCreated?: (taskId: Id<"tasks">, assigneeIds: readonly Id<"users">[]) => void
}) {
  const titleRef = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState("")
  // Tiptap doc JSON (or undefined if untouched). Stored as the same shape
  // task-detail-overview emits, so the create + edit paths agree on format.
  const [description, setDescription] = useState<unknown>(undefined)
  const [projectId, setProjectId] = useState<Id<"projects"> | undefined>()
  const [statusId, setStatusId] = useState<Id<"statuses"> | undefined>()
  const [assigneeIds, setAssigneeIds] = useState<Id<"users">[]>([])
  const [workCategoryId, setWorkCategoryId] = useState<Id<"workCategories"> | undefined>()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [showDescription, setShowDescription] = useState(false)

  const createTask = useMutation(api.tasks.create)
  // Reference data for the pickers: the one `workspaceRefs` query every task
  // surface reads (§5.4). Archived statuses/projects/categories are not offered.
  const { isAuthenticated } = useConvexAuth()
  const refs = useQuery(api.workspaceRefs.get, isAuthenticated && open ? {} : "skip")
  const { statuses, categories, projects, orgMembers, defaultStatus } = useMemo(() => {
    if (!refs) return { statuses: [], categories: [], projects: [], orgMembers: [], defaultStatus: undefined }
    const clientById = new Map(refs.clients.map((c) => [c._id, c]))
    const activeStatuses = refs.statuses.filter((st) => !st.archived)
    return {
      statuses: activeStatuses,
      categories: refs.workCategories.filter((c) => !c.archived),
      projects: refs.projects
        .filter((p) => !p.archived)
        .map((p) => {
          const client = clientById.get(p.clientId)
          return {
            _id: p._id,
            name: p.name,
            clientName: client?.name ?? "",
            clientPrefix: client?.prefix ?? undefined,
            clientUsePrefix: client?.usePrefix,
          }
        }),
      orgMembers: refs.members.map((m) => ({ _id: m._id, name: m.name, imageUrl: m.imageUrl ?? undefined, isAgent: m.isAgent })),
      // What the server picks without a status: the backlog default (§4.1).
      defaultStatus: activeStatuses.find((st) => st.category === "backlog" && st.isDefault),
    }
  }, [refs])

  // Focus title on open
  useEffect(() => {
    if (open) {
      setTimeout(() => {
        const input = titleRef.current
        if (!input) return
        input.focus()
        // A long prefilled name is read from its beginning. Moving the cursor alone does not scroll there.
        input.setSelectionRange(0, 0)
        input.scrollLeft = 0
      }, 100)
    }
  }, [open])

  // Apply the opener's prefill (e.g. the group a "+" was clicked in)
  const [appliedDefaults, setAppliedDefaults] = useState<TaskFormDefaults | undefined>()
  if (open && defaults && appliedDefaults !== defaults) {
    setAppliedDefaults(defaults)
    // What an earlier opener filled in does not stay for the next one.
    if (defaults.statusId || appliedDefaults?.statusId) setStatusId(defaults.statusId)
    if (defaults.projectId) setProjectId(defaults.projectId)
    if (defaults.title) setTitle(defaults.title)
    if (defaults.assigneeIds || appliedDefaults?.assigneeIds) setAssigneeIds(defaults.assigneeIds ?? [])
  }

  function resetForm() {
    setTitle("")
    setDescription(undefined)
    setProjectId(undefined)
    setStatusId(undefined)
    setAssigneeIds([])
    setWorkCategoryId(undefined)
    setShowDescription(false)
    // "Add another" starts from the same prefill.
    setAppliedDefaults(undefined)
  }

  async function handleCreate(keepOpen: boolean) {
    const trimmed = title.trim()
    if (!trimmed || isSubmitting) return
    setIsSubmitting(true)
    try {
      const taskId = await createTask({
        title: trimmed,
        description: isTiptapDocEmpty(description) ? undefined : JSON.stringify(description),
        projectId,
        statusId,
        assigneeIds: assigneeIds.length > 0 ? assigneeIds : undefined,
        workCategoryId,
        email: defaults?.email,
      })
      onCreated?.(taskId, assigneeIds)
      resetForm()
      if (keepOpen) {
        toast.success("Task created — add another")
        setTimeout(() => titleRef.current?.focus(), 100)
      } else {
        onOpenChange(false)
        toast.success("Task created")
      }
    } catch (err) {
      toastError(err, "Failed to create task")
    } finally {
      setIsSubmitting(false)
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault()
      handleCreate(e.shiftKey && !defaults?.email)
    }
  }

  // Resolved display values
  const selectedProject = projects.find((p) => p._id === projectId)
  const selectedStatus = statuses.find((s) => s._id === statusId)
  const selectedCategory = categories.find((c) => c._id === workCategoryId)
  const selectedAssignees = peopleFirst(orgMembers.filter((m) => assigneeIds.includes(m._id)))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogFullscreenContent>
        <div
          data-expanded={showDescription}
          className="relative flex max-h-[80vh] w-full flex-col gap-0 overflow-hidden rounded-xl surface-raised bg-background p-0 ring-1 ring-border shadow-xl outline-none transition-[max-width] duration-200 ease-out max-w-140 data-[expanded=true]:max-w-190"
          onKeyDown={handleKeyDown}
        >
        <DialogTitle className="sr-only">Create task</DialogTitle>
        <DialogDescription className="sr-only">Fill in the details to create a new task</DialogDescription>
        <Button
          type="button"
          onClick={() => onOpenChange(false)}
          variant="quiet"
          size="icon-sm"
          className="absolute top-3 right-3 z-10"
          aria-label="Close"
        >
          <XIcon />
        </Button>
        {/* Project picker */}
        <div className="flex items-center gap-2 px-5 pt-4 pb-3">
          <ProjectPicker
            projects={projects}
            value={projectId}
            onChange={setProjectId}
            selectedLabel={selectedProject ? projectPickerLabel(selectedProject) : undefined}
          />
        </div>

        {/* Title */}
        <div className="px-5 pb-2 text-lg font-medium">
          <Input
            ref={titleRef}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Task name"
            aria-label="Task name"
            variant="ghost"
            inputSize="inherit"
          />
        </div>

        {/* Description — min-h-0 lets this flex item shrink past its content
            so overflow-y-auto actually scrolls instead of pushing the modal
            past max-h-[80vh] and getting clipped by the outer overflow-hidden. */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-3">
          {showDescription ? (
            <TiptapEditor
              content={description}
              onUpdate={setDescription}
              placeholder="Add description..."
              autoFocus
              taskAssigneeIds={assigneeIds}
              // Create form: mentioning someone outside the current selection
              // auto-adds them as assignee (visible chip, removable) so the
              // mention notifies once the task is created.
              onNoAccessMention={(user) => {
                const userId = user.id as Id<"users">
                setAssigneeIds((prev) =>
                  prev.includes(userId) ? prev : [...prev, userId],
                )
                toast.info(`${user.label} hozzáadva assignee-ként, hogy értesüljön az említésről`)
              }}
            />
          ) : (
            <Button
              onClick={() => setShowDescription(true)}
              variant="quiet"
              size="sm"
              className="-ml-2.5"
            >
              <AlignLeftIcon />
              Add description
            </Button>
          )}
        </div>

        {/* Property pills */}
        <div className="flex flex-wrap items-center gap-1.5 px-5 pb-4">
          <StatusPicker
            statuses={statuses}
            value={statusId}
            onChange={setStatusId}
            selected={selectedStatus}
            placeholder={defaultStatus}
          />
          <AssigneePicker
            members={orgMembers}
            value={assigneeIds}
            onChange={setAssigneeIds}
            selected={selectedAssignees}
            me={refs?.me}
          />
          <CategoryPicker
            categories={categories}
            value={workCategoryId}
            onChange={setWorkCategoryId}
            selected={selectedCategory}
          />
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t bg-muted-subtle px-5 py-3">
          <span className="mr-auto text-3xs text-muted-foreground">
            {typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent) ? "\u2318" : "Ctrl"}+Enter
          </span>
          {/* The words of an email make one task. */}
          {defaults?.email ? null : (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => handleCreate(true)}
              disabled={!title.trim() || isSubmitting}
            >
              Create & add another
            </Button>
          )}
          <Button
            onClick={() => handleCreate(false)}
            disabled={!title.trim() || isSubmitting}
          >
            Create task
          </Button>
        </div>
        </div>
      </DialogFullscreenContent>
    </Dialog>
  )
}
