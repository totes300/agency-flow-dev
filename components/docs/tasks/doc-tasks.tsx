"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import type { Editor } from "@tiptap/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { DocEditorSlotsContext, useDocEditorSlots, type DocEditorSlots, type TaskSource } from "@/components/docs/editor/slots"
import { TITLE_MAX, openCheckboxes, readWords, tasksIn, type Draft } from "@/components/docs/tasks/drafts"
import { TaskMaker } from "@/components/docs/tasks/task-maker"
import { PageLink, TaskLine, TaskTag } from "@/components/docs/tasks/task-line"
import { agentCheck, assigneeSummary, withPerson } from "@/components/tasks/assignees"
import { PropertyMenu, type PropertyMenuKind, type PropertyMenuRequest } from "@/components/task-view/property-menus"
import { indexRefs, type RefIndex } from "@/components/task-view/row-model"
import { useTaskActions, type TaskActions } from "@/components/task-view/use-task-actions"
import { UNDO_MS } from "@/components/task-view/use-set-status"
import { docSchema } from "@/lib/docs/schema"
import { shortDate } from "@/lib/docs/dates"
import { formatDateToYMD, pluralize } from "@/lib/format"
import { buildTaskUrl } from "@/lib/task-detail"
import { toastError } from "@/lib/toast-helpers"

export type DocTask = FunctionReturnType<typeof api.docs.tasks.lines>[number]

/** What the page around the text shows of its tasks. */
export type PageTasks = { done: number; total: number; openCheckboxes: number; createAll: () => void; createFrom: (words: string) => Promise<void> }

type DocTasksValue = {
  /** Undefined until its first answer. */
  taskOf: (taskId: string) => DocTask | undefined
  /** What a task just made is called until the server tells. */
  titleOf: (taskId: string) => string | undefined
  index: RefIndex | null
  today: string
  actions: TaskActions
  openMenu: (kind: PropertyMenuKind, taskId: Id<"tasks">, anchor: HTMLElement) => void
  open: (task: { id: string; key: string | null }) => void
  /** In an earlier version of the page: what a line shows is the task as it is now, so nothing is changed there. */
  readOnly?: boolean
}

export const DocTasksContext = createContext<DocTasksValue | null>(null)

export function useDocTasks(): DocTasksValue {
  const value = useContext(DocTasksContext)
  if (!value) throw new Error("useDocTasks needs DocTasks around it")
  return value
}

const NO_TASKS = JSON.stringify({ lines: [], tags: [] })

/** The ids of the tasks in the text and how many open checkboxes there are, as the text changes. */
function useTasksIn(editor: Editor | null) {
  const [found, setFound] = useState({ tasks: NO_TASKS, open: 0 })
  useEffect(() => {
    if (!editor) return
    const look = () => {
      const tasks = JSON.stringify(tasksIn(editor.state.doc))
      const open = openCheckboxes(editor.state.doc).length
      setFound((now) => (now.tasks === tasks && now.open === open ? now : { tasks, open }))
    }
    const onTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) look()
    }
    look()
    editor.on("transaction", onTransaction)
    return () => void editor.off("transaction", onTransaction)
  }, [editor])
  const ids = useMemo(() => JSON.parse(found.tasks) as { lines: string[]; tags: string[] }, [found.tasks])
  return { ids, open: found.open }
}

/** What handlers need at the moment they run. */
class Host {
  maker: TaskMaker | null = null
  doneStatusId?: Id<"statuses">
  /** The assignees of a new task: with only an agent named, also whoever makes it. */
  assigneesFor: (ids: readonly string[]) => Id<"users">[] = (ids) => ids as Id<"users">[]
  update(next: Partial<Pick<Host, "maker" | "doneStatusId" | "assigneesFor">>) {
    Object.assign(this, next)
  }
}

/**
 * Tasks in a page (docs/prd-docs.md §4). The text holds only their ids: what a
 * line shows is read from the task, and a change on the line is a change to the
 * task. `children` gets the counts and "create all".
 */
export function DocTasks({
  docId,
  editor,
  children,
}: {
  docId: Id<"docs">
  editor: Editor | null
  children: (tasks: PageTasks) => ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const create = useMutation(api.docs.tasks.create)
  const undoCreate = useMutation(api.docs.tasks.undoCreate)
  const refs = useQuery(api.workspaceRefs.get, {})
  const index = useMemo(() => (refs ? indexRefs(refs) : null), [refs])
  const actions = useTaskActions()
  const [today] = useState(() => formatDateToYMD(new Date()))
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>(new Map())
  const [menu, setMenu] = useState<PropertyMenuRequest | null>(null)

  const { ids, open: openCount } = useTasksIn(editor)
  const taskIds = useMemo(() => [...ids.lines, ...ids.tags], [ids])
  const answer = useQuery(api.docs.tasks.lines, taskIds.length > 0 ? { docId, taskIds } : "skip")
  // Another line on the page asks anew; the others stay as they are meanwhile.
  const [shown, setShown] = useState<DocTask[]>([])
  if (answer && answer !== shown) setShown(answer)
  const byId = useMemo(() => new Map(shown.map((t) => [t.id, t])), [shown])

  const doneStatusId = refs?.statuses.find((s) => s.category === "completed" && s.isDefault && !s.archived)?._id
  const [host] = useState(() => new Host())
  const assigneesFor = useMemo(() => {
    const isAgent = agentCheck(refs?.members ?? [])
    return (ids: readonly string[]) => withPerson(ids as Id<"users">[], refs?.me, isAgent)
  }, [refs])
  useEffect(() => host.update({ doneStatusId, assigneesFor }), [host, doneStatusId, assigneesFor])
  useEffect(() => {
    if (!editor) return
    const next = new TaskMaker(
      editor,
      {
        create: (drafts, known) =>
          create({
            docId,
            known,
            lines: drafts.map((d) => ({
              title: d.title.slice(0, TITLE_MAX),
              assigneeIds: host.assigneesFor(d.assigneeIds),
              dueDate: d.dueDate,
              statusId: d.ticked ? host.doneStatusId : undefined,
              quote: d.quote,
              parent: d.parent as number | Id<"tasks"> | undefined,
            })),
          }),
        undoCreate: (made) => undoCreate({ docId, taskIds: made as Id<"tasks">[] }),
      },
      toastError,
    )
    host.update({ maker: next })
    return () => {
      next.detach()
      host.update({ maker: null })
    }
  }, [editor, docId, create, undoCreate, host])

  const make = useCallback(
    async (source: TaskSource) => {
      const { maker } = host
      if (!maker || !refs) return
      const made = await maker.make(source, refs.members)
      if (!made) return
      setTitles((now) => new Map([...now, ...made.taskIds.map((id, i) => [id, made.drafts[i].title] as const)]))
      toast(saidOf(made.drafts, refs.members, assigneesFor), {
        duration: UNDO_MS,
        action: { label: "Undo", onClick: () => void maker.takeBack(made.taskIds) },
      })
    },
    [host, refs, assigneesFor],
  )

  /** From text nobody edits here (a call's summary): the task is made, the text stays as it came. */
  const createFrom = async (words: string) => {
    const read = readWords([docSchema().text(words)], refs?.members ?? [], new Date())
    try {
      const made = await create({
        docId,
        known: taskIds,
        lines: [{ ...read, title: (read.title || words).slice(0, TITLE_MAX), assigneeIds: assigneesFor(read.assigneeIds), quote: words }],
      })
      toast(saidOf([{ ...read, quote: words, ticked: false, kind: "tag", pos: 0 }], refs?.members ?? [], assigneesFor), {
        duration: UNDO_MS,
        action: { label: "Undo", onClick: () => void undoCreate({ docId, taskIds: made }).catch((e) => toastError(e, "It could not be undone")) },
      })
    } catch (error) {
      toastError(error, "The task could not be created")
    }
  }

  const value = useMemo<DocTasksValue>(
    () => ({
      taskOf: (id) => byId.get(id),
      titleOf: (id) => titles.get(id),
      index,
      today,
      actions,
      openMenu: (kind, taskId, anchor) => setMenu((now) => (now?.anchor === anchor && now.kind === kind ? null : { kind, taskIds: [taskId], anchor })),
      open: ({ id, key }) => router.push(`${pathname}${buildTaskUrl(new URLSearchParams(window.location.search), { id, identifier: key })}`, { scroll: false }),
    }),
    [byId, titles, index, today, actions, router, pathname],
  )
  const outer = useDocEditorSlots()
  const slots = useMemo<DocEditorSlots>(
    () => ({
      ...outer,
      renderTaskLine: (taskId) => <TaskLine taskId={taskId} />,
      renderTaskTag: (taskId) => <TaskTag taskId={taskId} />,
      renderPage: (id) => <PageLink docId={id} />,
      createTask: (_editor, source) => void make(source),
    }),
    [make, outer],
  )

  const counted = ids.lines.flatMap((id) => byId.get(id) ?? []).filter((t) => t.task && !t.gone)
  const done = counted.filter((t) => t.task?.statusCategory === "completed" || t.task?.statusCategory === "canceled").length
  const menuTasks = menu ? menu.taskIds.flatMap((id) => byId.get(id)?.task ?? []) : []

  return (
    <DocTasksContext.Provider value={value}>
      <DocEditorSlotsContext.Provider value={slots}>
        {children({
          done,
          total: counted.length,
          openCheckboxes: openCount,
          createFrom,
          createAll: () => {
            if (editor) void make({ type: "lines", positions: openCheckboxes(editor.state.doc) })
          },
        })}
      </DocEditorSlotsContext.Provider>
      {index ? <PropertyMenu request={menu} tasks={menuTasks} index={index} actions={actions} onClose={() => setMenu(null)} /> : null}
    </DocTasksContext.Provider>
  )
}

/** Says what was filled in, so a wrong guess is seen at once. */
function saidOf(drafts: readonly Draft[], members: readonly { _id: string; name: string; isAgent?: boolean }[], assigneesFor: Host["assigneesFor"]): string {
  const under = drafts.filter((d) => d.parent !== undefined).length
  if (drafts.length > 1) {
    return under === drafts.length - 1 && drafts[0].parent === undefined
      ? `Task created with ${under} ${pluralize(under, "sub-task", "sub-tasks")}`
      : `${drafts.length} tasks created`
  }
  const [draft] = drafts
  const assignees = assigneesFor(draft.assigneeIds).flatMap((id) => members.find((m) => m._id === id) ?? [])
  const who = assignees.length > 0 ? ` for ${assigneeSummary(assignees)}` : draft.parent === undefined ? ", nobody assigned" : ""
  return `Task created${who}${draft.dueDate ? `, due ${shortDate(new Date(`${draft.dueDate}T12:00`).getTime())}` : ""}`
}

