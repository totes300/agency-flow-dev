"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useSearchParams } from "next/navigation"
import { useConvex, useMutation, useQueries, useQuery, type RequestForQueries } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import type { Editor, JSONContent } from "@tiptap/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { RunView } from "@/convex/agents/runViews"
import type { Id } from "@/convex/_generated/dataModel"
import { anchorDraft, attachCommentMarks, beginDraft, canAnchor, draftPlace, showMarks, wordsIn, type DraftPlace } from "@/components/docs/comments/comment-marks"
import { CommentMargin } from "@/components/docs/comments/comment-margin"
import { CommentPanel } from "@/components/docs/comments/comment-panel"
import { CommentsButton } from "@/components/docs/comments/comments-button"
import { CARDS_FROM_WIDTH, PANEL_FROM_WIDTH, cardRoom, isGone, mentionedIn, type Filter, type Thread } from "@/components/docs/comments/model"
import type { NewImage } from "@/components/docs/comments/use-comment-image"
import { domAt, scrollerOf } from "@/components/docs/editor/geometry"
import { DocEditorSlotsContext, useDocEditorSlots, type CommentTarget, type DocEditorSlots } from "@/components/docs/editor/slots"
import { HeaderActions } from "@/components/header-actions"
import { anchorsOf, nearOf } from "@/lib/docs/anchors"
import { firstName } from "@/lib/format"
import { COMMENT_PARAM } from "@/lib/task-detail"
import { toastError } from "@/lib/toast-helpers"

export type Draft = { about: Thread["about"]; words: string }
type Active = { id: string; reply: boolean; /** Just sent: the keyboard goes on from its card. */ focus?: boolean }

type DocCommentsValue = {
  docId: Id<"docs">
  editor: Editor | null
  /** False on an archived page: everything reads, nothing is written. */
  canWrite: boolean
  /** Undefined until its first answer. */
  open: Thread[] | undefined
  resolved: Thread[] | undefined
  /** The comments could not be read. */
  failed: boolean
  /** The runs of agents on this page, newest first; empty until they are there. */
  runs: readonly RunView[]
  runsFailed: boolean
  /** Who is reading. */
  viewerId: string | undefined
  /** There are more than were loaded. */
  more: boolean
  /** Ids of the threads whose words are in the text. */
  inText: ReadonlySet<string>
  /** The words of a thread as they are now. */
  wordsOf: (threadId: string) => string | undefined
  /** Its words were deleted. */
  gone: (thread: Thread) => boolean
  active: Active | null
  /** The comment a link or the Inbox led to. */
  target: string | null
  openThread: (threadId: string, reply?: boolean) => void
  /** Opens a thread in the list, also one that is resolved or was not loaded. */
  showThread: (threadId: Id<"docThreads">) => void
  close: () => void
  draft: Draft | null
  startOnPage: () => void
  send: (content: JSONContent, image?: NewImage) => Promise<void>
  cancelDraft: () => void
  onDraftEmpty: (empty: boolean) => void
  tellWho: (content: JSONContent, missed: readonly string[]) => void
  goTo: (threadId: string) => void
  /** There is room for cards beside the text. */
  fits: boolean
  panelOpen: boolean
  setPanelOpen: (open: boolean) => void
  filter: Filter
  setFilter: (filter: Filter) => void
}

const NO_RUNS: readonly RunView[] = []

const DocCommentsContext = createContext<DocCommentsValue | null>(null)

export function useDocComments(): DocCommentsValue {
  const value = useContext(DocCommentsContext)
  if (!value) throw new Error("useDocComments needs DocComments around it")
  return value
}

/** The threads in the text and their words, as it changes. */
function useAnchors(editor: Editor | null) {
  const [found, setFound] = useState({ key: "[]", at: 0 })
  useEffect(() => {
    if (!editor) return
    const look = () => {
      const key = JSON.stringify([...anchorsOf(editor.state.doc)].map(([id, { words }]) => [id, words.replace(/\s+/g, " ").trim()]))
      setFound((now) => (now.key === key && now.at > 0 ? now : { key, at: Date.now() }))
    }
    const onTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) look()
    }
    look()
    editor.on("transaction", onTransaction)
    return () => void editor.off("transaction", onTransaction)
  }, [editor])
  const words = useMemo(() => new Map(JSON.parse(found.key) as [string, string][]), [found.key])
  const inText = useMemo(() => new Set(words.keys()), [words])
  return { words, inText, at: found.at }
}

/** The width the page has and where it starts, and the height of what scrolls it. */
function useRoom() {
  const ref = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState({ left: 0, width: 0, height: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const scroller = scrollerOf(el)
    const measure = () => {
      const next = { left: el.getBoundingClientRect().left, width: el.clientWidth, height: scroller.clientHeight }
      setRoom((now) => (now.left === next.left && now.width === next.width && now.height === next.height ? now : next))
    }
    const sizes = new ResizeObserver(measure)
    sizes.observe(el)
    sizes.observe(scroller)
    return () => sizes.disconnect()
  }, [])
  return { ref, ...room }
}

/** A list with the thread that was asked for by itself, when it belongs there and is not in it. */
const withExtra = (threads: Thread[] | undefined, extra: Thread | null | undefined, resolved: boolean) =>
  threads && extra && extra.resolved === resolved && !threads.some((thread) => thread.id === extra.id) ? [...threads, extra] : threads

/** What handlers need at the moment they run. */
class Host {
  draftEmpty = true
  sending = false
  update(next: Partial<Pick<Host, "draftEmpty" | "sending">>) {
    Object.assign(this, next)
  }
}

/**
 * Comments on a page (docs/prd-docs.md §5): goes around the page's column, inside
 * DocTasks. It puts the cards beside the text, the list on the right and its
 * button in the header; `PageThreads` and `AddCommentButton` go under the title.
 */
export function DocComments({
  docId,
  editor,
  hasText = true,
  canWrite,
  children,
}: {
  docId: Id<"docs">
  editor: Editor | null
  /** False on a page without a text of its own: no editor will come. */
  hasText?: boolean
  canWrite: boolean
  children: ReactNode
}) {
  const convex = useConvex()
  const startThread = useMutation(api.docs.comments.start)
  const setUnread = useMutation(api.docs.comments.setUnread)
  const [active, setActive] = useState<Active | null>(null)
  const [target, setTarget] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [filter, setFilter] = useState<Filter>({ state: "open", person: null })
  const [wanted, setWanted] = useState<Id<"docThreads"> | null>(null)
  const [host] = useState(() => new Host())

  const wantsResolved = panelOpen && filter.state !== "open"
  // Not useQuery: that throws, and the page has to stay when only its comments cannot be read.
  const lists = useQueries(
    useMemo<RequestForQueries>(
      () => ({
        open: { query: api.docs.comments.list, args: { docId, state: "open" } },
        runs: { query: api.agents.runs.forDoc, args: { docId } },
        ...(wantsResolved ? { resolved: { query: api.docs.comments.list, args: { docId, state: "resolved" } } } : {}),
        ...(wanted ? { wanted: { query: api.docs.comments.one, args: { threadId: wanted } } } : {}),
      }),
      [docId, wantsResolved, wanted],
    ),
  ) as Record<"open" | "resolved", FunctionReturnType<typeof api.docs.comments.list> | Error | undefined> & { runs: RunView[] | Error | undefined; wanted: Thread | null | Error | undefined }
  const failed = lists.open instanceof Error || lists.resolved instanceof Error
  const openList = lists.open instanceof Error ? undefined : lists.open
  const resolvedList = lists.resolved instanceof Error ? undefined : lists.resolved
  const extra = lists.wanted instanceof Error ? null : lists.wanted
  const open = useMemo(() => withExtra(openList?.threads, extra, false), [openList, extra])
  const resolved = useMemo(() => withExtra(resolvedList?.threads, extra, true), [resolvedList, extra])
  const runsFailed = lists.runs instanceof Error
  const runs = lists.runs instanceof Error ? NO_RUNS : (lists.runs ?? NO_RUNS)
  const { words, inText, at } = useAnchors(editor)
  const { ref: roomRef, left, width, height } = useRoom()
  const fits = !panelOpen && width >= CARDS_FROM_WIDTH

  // ── Colours in the text ──
  const openIds = useMemo(() => new Set<string>((open ?? []).map((thread) => thread.id)), [open])
  const activeId = active?.id ?? null
  useEffect(() => (editor ? attachCommentMarks(editor) : undefined), [editor])
  useEffect(() => {
    if (!editor) return
    // A moment later: redrawing the words a click has just landed on, before the editor
    // has heard of the click, would put the cursor back where it was.
    const timer = setTimeout(() => {
      if (!editor.isDestroyed) editor.view.dispatch(showMarks(editor.state, { open: openIds, active: activeId }))
    }, 0)
    return () => clearTimeout(timer)
  }, [editor, openIds, activeId])

  // ── Places ──
  const narrow = width < PANEL_FROM_WIDTH
  const show = useCallback(
    ({ view }: Editor, from: number, onImage: boolean) => {
      const el = onImage ? domAt(view, from) : view.domAtPos(from + 1).node.parentElement
      // On a phone the list covers the lower half.
      el?.scrollIntoView({ block: narrow ? "start" : "center" })
    },
    [narrow],
  )
  const goTo = useCallback(
    (threadId: string) => {
      if (!editor || editor.isDestroyed) return
      const anchor = anchorsOf(editor.state.doc).get(threadId)
      if (anchor) show(editor, anchor.ranges[0].from, anchor.onImage)
    },
    [editor, show],
  )

  // ── Opening ──
  const clearDraft = useCallback(() => {
    setDraft(null)
    host.update({ draftEmpty: true })
    if (editor && !editor.isDestroyed) editor.view.dispatch(showMarks(editor.state, { draft: null }))
  }, [editor, host])
  const cancelDraft = useCallback(() => {
    clearDraft()
    if (editor && !editor.isDestroyed) editor.commands.focus(null, { scrollIntoView: false })
  }, [clearDraft, editor])
  const openThread = useCallback(
    (id: string, reply = false) => {
      if (host.draftEmpty) clearDraft()
      setActive({ id, reply })
      setTarget(null)
      if (fits || !inText.has(id)) return
      setPanelOpen(true)
      if (narrow) goTo(id)
    },
    [clearDraft, fits, goTo, host, inText, narrow],
  )
  const showThread = useCallback(
    (id: Id<"docThreads">) => {
      if (host.draftEmpty) clearDraft()
      setWanted(id)
      setFilter({ state: "all", person: null })
      setPanelOpen(true)
      setActive({ id, reply: false, focus: true })
      setTarget(null)
    },
    [clearDraft, host],
  )
  const close = useCallback(() => setActive(null), [])
  const showPanel = useCallback(
    (show: boolean) => {
      setPanelOpen(show)
      // Without cards the new comment was in the list; what was typed comes back with the next one.
      if (!show && !host.sending && width < CARDS_FROM_WIDTH && draft && draft.about !== "page") clearDraft()
    },
    [clearDraft, draft, host, width],
  )

  // Open and seen is read, also for what comes in meanwhile.
  const unreadId = open?.find((thread) => thread.id === activeId && thread.unread)?.id ?? resolved?.find((thread) => thread.id === activeId && thread.unread)?.id
  useEffect(() => {
    if (!unreadId) return
    const read = () => {
      if (document.visibilityState === "visible") void setUnread({ threadId: unreadId, unread: false }).catch(() => {})
    }
    read()
    document.addEventListener("visibilitychange", read)
    return () => document.removeEventListener("visibilitychange", read)
  }, [unreadId, setUnread])

  // ── Starting ──
  const begin = useCallback(
    (ed: Editor, on: CommentTarget) => {
      if (host.sending) return
      const { doc } = ed.state
      const node = on.type === "image" ? doc.nodeAt(on.pos) : null
      const there = node?.attrs.threadId as string | null | undefined
      if (there && openIds.has(there)) return openThread(there, true)
      const place: DraftPlace = on.type === "image" ? { from: on.pos, to: on.pos + (node?.nodeSize ?? 0), onImage: true } : { from: on.from, to: on.to, onImage: false }
      if (!canAnchor(ed.state, place)) {
        toast("Code cannot carry a comment. Comment on a line beside it, or on the page.")
        return
      }
      ed.view.dispatch(beginDraft(ed.state, place))
      setActive(null)
      setDraft(place.onImage ? { about: "image", words: "" } : { about: "text", words: wordsIn(doc, place.from, place.to) || "…" })
      if (!fits) setPanelOpen(true)
      if (narrow) show(ed, place.from, place.onImage)
    },
    [fits, host, narrow, openIds, openThread, show],
  )
  const startOnPage = useCallback(() => {
    if (host.sending) return
    clearDraft()
    setActive(null)
    setDraft({ about: "page", words: "" })
  }, [clearDraft, host])

  const members = useQuery(api.workspaceRefs.get, {})?.members
  const me = useQuery(api.users.current)?._id
  const tellWho = useCallback(
    (content: JSONContent, missed: readonly string[]) => {
      if (missed.length > 0) {
        toast(`${missed.join(", ")} cannot open this page, so nobody told them.`)
        return
      }
      // An agent has no Inbox: it answers in the thread.
      const names = mentionedIn(content).flatMap((id) => (id === me ? [] : (members?.find((m) => m._id === id && !m.isAgent)?.name ?? [])))
      if (names.length > 0) toast(`${names.map(firstName).join(", ")} ${names.length === 1 ? "gets" : "get"} it in the Inbox`)
    },
    [me, members],
  )
  const send = useCallback(
    async (content: JSONContent, image?: NewImage) => {
      if (!draft) return
      const place = editor && !editor.isDestroyed ? draftPlace(editor.state) : null
      const near = editor && place && !place.onImage ? nearOf(editor.state.doc, place) : undefined
      const src = editor && place?.onImage ? (editor.state.doc.nodeAt(place.from)?.attrs.src as string | undefined) : undefined
      host.update({ sending: true })
      try {
        const { threadId, missed } = await startThread({
          docId,
          content,
          image,
          ...(draft.about === "text" ? { quote: draft.words, near } : draft.about === "image" ? { onImage: true, src } : {}),
        })
        if (draft.about !== "page" && editor && !editor.isDestroyed) editor.view.dispatch(anchorDraft(editor.state, threadId))
        setDraft(null)
        setActive({ id: threadId, reply: false, focus: true })
        host.update({ draftEmpty: true })
        tellWho(content, missed)
      } finally {
        host.update({ sending: false })
      }
    },
    [docId, draft, editor, host, startThread, tellWho],
  )

  // A link to a comment, once the text is there. The task panel has its own.
  const params = useSearchParams()
  const linked = params.has("task") ? null : params.get(COMMENT_PARAM)
  const latest = useRef({ goTo, fits })
  useEffect(() => {
    latest.current = { goTo, fits }
  })
  useEffect(() => {
    if (!linked || (hasText && !editor)) return
    let current = true
    convex.query(api.docs.comments.locate, { docId, commentId: linked }).then(
      (found) => {
        if (!current) return
        const url = new URL(window.location.href)
        url.searchParams.delete(COMMENT_PARAM)
        window.history.replaceState(null, "", url)
        if (!found) return void toast("This comment was deleted, or you cannot read it.")
        const { threadId, resolved, aboutPage } = found
        const beside = !!editor && anchorsOf(editor.state.doc).has(threadId) && latest.current.fits
        if (resolved || (!aboutPage && !beside)) {
          setFilter({ state: resolved ? "all" : "open", person: null })
          setPanelOpen(true)
        }
        // It may be older than the threads the list loads.
        setWanted(threadId)
        setActive({ id: threadId, reply: false })
        setTarget(linked)
        latest.current.goTo(threadId)
      },
      (error) => toastError(error, "The comment could not be opened"),
    )
    return () => {
      current = false
    }
  }, [linked, editor, hasText, docId, convex])

  const outer = useDocEditorSlots()
  const slots = useMemo<DocEditorSlots>(
    () => ({
      ...outer,
      onComment: canWrite ? begin : undefined,
      onOpenThread: (ids) => {
        const id = ids.find((each) => openIds.has(each))
        if (id) openThread(id)
      },
    }),
    [outer, canWrite, begin, openIds, openThread],
  )
  const value = useMemo<DocCommentsValue>(
    () => ({
      docId,
      editor,
      canWrite,
      open,
      resolved,
      failed,
      runs,
      runsFailed,
      viewerId: me,
      more: (openList?.more ?? false) || (resolvedList?.more ?? false),
      inText,
      wordsOf: (id) => words.get(id),
      gone: (thread) => at > 0 && isGone(thread, inText, at),
      active,
      target,
      openThread,
      showThread,
      close,
      draft,
      startOnPage,
      send,
      cancelDraft,
      onDraftEmpty: (draftEmpty) => host.update({ draftEmpty }),
      tellWho,
      goTo,
      fits,
      panelOpen,
      setPanelOpen: showPanel,
      filter,
      setFilter,
    }),
    [docId, editor, canWrite, open, openList?.more, resolved, resolvedList?.more, failed, runs, runsFailed, me, inText, words, at, active, target, openThread, showThread, close, draft, startOnPage, send, cancelDraft, host, tellWho, goTo, fits, panelOpen, showPanel, filter],
  )

  const hasCards = fits && ((draft !== null && draft.about !== "page") || (open ?? []).some((thread) => inText.has(thread.id)))
  return (
    <DocCommentsContext.Provider value={value}>
      <DocEditorSlotsContext.Provider value={slots}>
        <HeaderActions>
          <CommentsButton />
        </HeaderActions>
        <div ref={roomRef} className="flex items-start">
          <div
            className="relative min-w-0 flex-1"
            style={hasCards ? { paddingRight: cardRoom(width) } : undefined}
            onPointerDown={(event) => {
              const { target: at, currentTarget } = event
              // Menus of the cards live elsewhere in the document, and still tell this column.
              if (!(at instanceof Element) || !currentTarget.contains(at) || at.closest("[data-comments]")) return
              if (draft && host.draftEmpty) clearDraft()
              close()
            }}
          >
            {children}
            {editor ? <CommentMargin editor={editor} /> : null}
          </div>
          {panelOpen ? <CommentPanel docked={width >= PANEL_FROM_WIDTH} left={left} width={width} height={height} /> : null}
        </div>
      </DocEditorSlotsContext.Provider>
    </DocCommentsContext.Provider>
  )
}
