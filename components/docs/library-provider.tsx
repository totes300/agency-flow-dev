"use client"

import { createContext, useCallback, useContext, useMemo, useRef, useState, useTransition, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { PlaceInput } from "@/convex/docs/pages"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { MoveDialog } from "@/components/docs/move-dialog"
import { isMail } from "@/lib/docs/mail"
import { docHref, docLabel, placeHref, placeKey } from "@/lib/docs/places"
import { pluralize } from "@/lib/format"
import { toastError } from "@/lib/toast-helpers"

export type DocRef = { _id: Id<"docs">; title: string; kind?: "page" | "brief"; place: PlaceInput; parentDocId: Id<"docs"> | null; callSource?: string | null; isCalls?: boolean; /** In Trash. */ archived?: boolean }

export type MoveTarget = {
  place: PlaceInput
  parentDocId?: Id<"docs">
  beforeId?: Id<"docs">
  afterId?: Id<"docs">
  /** What the toast says: "Moved to <name>". */
  name: string
  /** "The project team can read": the question before more people get to read it. */
  readers: string
}

type Library = {
  /** The page that is open in Docs. */
  currentDocId?: string
  isOpen: (key: string) => boolean
  toggle: (key: string) => void
  /** Opens every step above a page, so its row can be seen. */
  reveal: (keys: readonly string[]) => void
  treeHidden: boolean
  setTreeHidden: (hidden: boolean) => void
  /** Makes a page and opens it. */
  createPage: (place: PlaceInput, parentDocId?: Id<"docs">) => Promise<void>
  move: (doc: DocRef, target: MoveTarget) => Promise<void>
  askMove: (doc: DocRef) => void
  /** Into Trash, with the pages inside. */
  trash: (doc: DocRef) => Promise<void>
  duplicate: (doc: DocRef) => Promise<void>
  setFavorite: (docId: Id<"docs">, favorite: boolean) => Promise<void>
  setAdminsOnly: (docId: Id<"docs">, adminsOnly: boolean) => Promise<void>
  /** The page being dragged in a tree. */
  dragged: DocRef | null
  setDragged: (doc: DocRef | null) => void
}

const LibraryContext = createContext<Library | null>(null)

export function useLibrary(): Library {
  const library = useContext(LibraryContext)
  if (!library) throw new Error("useLibrary needs a LibraryProvider")
  return library
}

const OPEN_KEY = "docs:open"
const HIDDEN_KEY = "docs:tree-hidden"

function stored<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback
  try {
    return (JSON.parse(window.localStorage.getItem(key) ?? "null") as T | null) ?? fallback
  } catch {
    return fallback
  }
}

function store(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Private windows can refuse storage; the tree just starts closed next time.
  }
}

/** The open state of the tree and everything one can do to a page, with its questions and Undo. */
export function LibraryProvider({ children, currentDocId }: { children: ReactNode; currentDocId?: string }) {
  const router = useRouter()
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(stored<string[]>(OPEN_KEY, [])))
  const [treeHidden, setTreeHiddenState] = useState(() => stored(HIDDEN_KEY, false))
  const [dragged, setDragged] = useState<DocRef | null>(null)
  const [moving, setMoving] = useState<DocRef | null>(null)
  const [widening, setWidening] = useState<{ doc: DocRef; target: MoveTarget; inside: number } | null>(null)

  const create = useMutation(api.docs.pages.create)
  const moveDoc = useMutation(api.docs.pages.move)
  const trashDoc = useMutation(api.docs.pages.trash)
  const restoreDoc = useMutation(api.docs.pages.restore)
  const duplicateDoc = useMutation(api.docs.pages.duplicate)
  const favoriteDoc = useMutation(api.docs.pages.setFavorite)
  const lockDoc = useMutation(api.docs.pages.setAdminsOnly)

  const reveal = useCallback((keys: readonly string[]) => {
    setOpen((now) => {
      if (keys.every((key) => now.has(key))) return now
      const next = new Set([...now, ...keys])
      store(OPEN_KEY, [...next])
      return next
    })
  }, [])

  const toggle = useCallback((key: string) => {
    setOpen((now) => {
      const next = new Set(now)
      if (!next.delete(key)) next.add(key)
      store(OPEN_KEY, [...next])
      return next
    })
  }, [])

  const setTreeHidden = useCallback((hidden: boolean) => {
    setTreeHiddenState(hidden)
    store(HIDDEN_KEY, hidden)
  }, [])

  // One press makes one page, also when the new page is slow to open.
  const making = useRef(false)
  const [opening, startOpening] = useTransition()
  const createPage = useCallback(
    async (place: PlaceInput, parentDocId?: Id<"docs">) => {
      if (making.current || opening) return
      making.current = true
      try {
        const docId = await create({ place, parentDocId })
        reveal([placeKey(place), ...(parentDocId ? [parentDocId] : [])])
        startOpening(() => router.push(`${docHref(docId)}?new=1`))
      } catch (error) {
        toastError(error, "The page could not be made")
      } finally {
        making.current = false
      }
    },
    [create, opening, reveal, router],
  )

  const move = useCallback(
    async (doc: DocRef, target: MoveTarget, confirmWider = false) => {
      const { place, parentDocId, beforeId, afterId } = target
      try {
        const result = await moveDoc({ docId: doc._id, place, parentDocId, beforeId, afterId, confirmWider })
        if (result.status === "confirm") {
          setWidening({ doc, target, inside: result.pagesInside })
          return
        }
        reveal([placeKey(place), ...(parentDocId ? [parentDocId] : [])])
        const reordered = placeKey(place) === placeKey(doc.place) && (parentDocId ?? null) === doc.parentDocId
        toast(reordered ? "Moved" : `Moved to ${target.name}`, {
          action: {
            label: "Undo",
            // Going back can also let more people read it; they could a moment ago.
            onClick: () => void moveDoc({ docId: doc._id, ...result.from, confirmWider: true }).catch((e) => toastError(e, "It could not be moved back")),
          },
        })
      } catch (error) {
        toastError(error, "The page could not be moved")
      }
    },
    [moveDoc, reveal],
  )

  const trash = useCallback(
    async (doc: DocRef) => {
      try {
        await trashDoc({ docId: doc._id })
        if (currentDocId === doc._id) router.push(doc.parentDocId ? docHref(doc.parentDocId) : placeHref(doc.place))
        toast(`${isMail(doc.callSource) ? "Thread" : "Page"} moved to Trash`, {
          action: { label: "Undo", onClick: () => void restoreDoc({ docId: doc._id }).catch((e) => toastError(e, "It could not be restored")) },
        })
      } catch (error) {
        toastError(error, "It could not be deleted")
      }
    },
    [trashDoc, currentDocId, restoreDoc, router],
  )

  const duplicate = useCallback(
    async (doc: DocRef) => {
      try {
        const copyId = await duplicateDoc({ docId: doc._id })
        toast("Duplicated", { action: { label: "Open", onClick: () => router.push(docHref(copyId)) } })
      } catch (error) {
        toastError(error, "The page could not be duplicated")
      }
    },
    [duplicateDoc, router],
  )

  const setFavorite = useCallback(
    async (docId: Id<"docs">, favorite: boolean) => {
      await favoriteDoc({ docId, favorite }).catch((e) => toastError(e, "Favorites could not be changed"))
    },
    [favoriteDoc],
  )

  const setAdminsOnly = useCallback(
    async (docId: Id<"docs">, adminsOnly: boolean) => {
      await lockDoc({ docId, adminsOnly }).catch((e) => toastError(e, "That could not be changed"))
    },
    [lockDoc],
  )

  const library = useMemo<Library>(
    () => ({
      currentDocId,
      isOpen: (key) => open.has(key),
      toggle,
      reveal,
      treeHidden,
      setTreeHidden,
      createPage,
      move,
      askMove: setMoving,
      trash,
      duplicate,
      setFavorite,
      setAdminsOnly,
      dragged,
      setDragged,
    }),
    [currentDocId, open, toggle, reveal, treeHidden, setTreeHidden, createPage, move, trash, duplicate, setFavorite, setAdminsOnly, dragged],
  )

  return (
    <LibraryContext.Provider value={library}>
      {children}
      {moving ? (
        <MoveDialog
          doc={moving}
          onClose={() => setMoving(null)}
          onPick={(target) => {
            setMoving(null)
            void move(moving, target)
          }}
        />
      ) : null}
      <ConfirmDialog
        open={widening !== null}
        onOpenChange={(isOpen) => !isOpen && setWidening(null)}
        title="Let more people read this?"
        description={
          widening
            ? `${widening.target.readers} “${docLabel(widening.doc)}”${
                widening.inside > 0 ? ` and the ${widening.inside === 1 ? "page" : `${widening.inside} ${pluralize(widening.inside, "page", "pages")}`} inside it` : ""
              }.`
            : ""
        }
        confirmLabel="Move it"
        onConfirm={() => {
          if (widening) void move(widening.doc, widening.target, true)
          setWidening(null)
        }}
      />
    </LibraryContext.Provider>
  )
}
