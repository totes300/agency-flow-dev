"use client"

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { EditorContent, useEditor, type Editor } from "@tiptap/react"
import { useConvex, useConvexConnectionState } from "convex/react"
import { BlockHandles, type BlockHandlesApi } from "@/components/docs/editor/block-handles"
import { DocSync, type Snapshot } from "@/components/docs/editor/doc-sync"
import { editorExtensions } from "@/components/docs/editor/extensions"
import { ImageViewer } from "@/components/docs/editor/image-viewer"
import { imageExtensions, pickImagesWith, type Upload } from "@/components/docs/editor/images"
import type { SearchPages } from "@/components/docs/editor/mention-items"
import { MentionMenu, SlashMenu } from "@/components/docs/editor/menus"
import { Outline } from "@/components/docs/editor/outline"
import { SaveNotice } from "@/components/docs/editor/save-notice"
import { useDocEditorSlots, type DocEditorSlots } from "@/components/docs/editor/slots"
import { useSuggestionMenu } from "@/components/docs/editor/suggestion-menu"
import { TableControls } from "@/components/docs/editor/table-controls"
import { SelectionToolbar } from "@/components/docs/editor/toolbar"
import type { Person } from "@/components/docs/editor/typed-chips"
import { useSnapshot } from "@/components/docs/editor/use-snapshot"
import { useImageUpload } from "@/components/tasks/tiptap-editor"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspaceMembers } from "@/lib/hooks/use-workspace-members"
import "./doc-editor.css"

export type DocEditorProps = {
  docId: string
  placeholder: string
  autoFocus?: boolean
  /** False while the page may be read but not changed (archived). */
  editable?: boolean
  /** Pages for the `@` menu, best first; without it the menu has people and dates. */
  searchPages?: SearchPages
  onEmptyChange?: (empty: boolean) => void
  /** The live editor, and null when it goes away. */
  onEditorReady?: (editor: Editor | null) => void
}

/**
 * The text of a page, written by several people at once. Everything typed is
 * saved as it is typed. Tasks, pages and comments in the text come from
 * `DocEditorSlotsContext`.
 */
export function DocEditor(props: DocEditorProps) {
  const { key, result, reload, reopen } = useSnapshot(props.docId)
  if (!result) return <DocEditorSkeleton />
  if ("failed" in result) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-ui text-muted-foreground">
        <p>{result.failed}</p>
        <Button type="button" variant="outline" size="sm" onClick={reload}>
          Try again
        </Button>
      </div>
    )
  }
  return <Pane key={key} {...props} snapshot={result.snapshot} reload={reload} reopen={reopen} />
}

export function DocEditorSkeleton() {
  return (
    <div role="status" aria-label="Loading the page" className="flex flex-col gap-4">
      <Skeleton className="h-4" />
      <Skeleton className="h-4" />
      <Skeleton className="h-4 w-4/5" />
    </div>
  )
}

const NOBODY: Person[] = []

/** The editor is created once: what it needs from the page around it, it asks here, when it needs it. */
class Host {
  slots: DocEditorSlots = {}
  people: readonly Person[] = NOBODY
  upload: Upload = () => Promise.reject(new Error("The page is not ready yet"))
  openBlockMenu: () => void = () => {}
  onEmptyChange?: (empty: boolean) => void
  onEditorReady?: (editor: Editor | null) => void
  update(next: Partial<Host>) {
    Object.assign(this, next)
  }
}

function Pane({
  docId,
  placeholder,
  autoFocus = false,
  editable = true,
  searchPages,
  onEmptyChange,
  onEditorReady,
  snapshot,
  reload,
  reopen,
}: DocEditorProps & { snapshot: Snapshot; reload: () => void; reopen: () => void }) {
  const convex = useConvex()
  const connected = useConvexConnectionState().isWebSocketConnected
  const slots = useDocEditorSlots()
  const people = useWorkspaceMembers() ?? NOBODY
  const { uploadHandlerRef, imageReuploadExtension } = useImageUpload()
  const slash = useSuggestionMenu("docSlash", "/")
  const mention = useSuggestionMenu("docMention", "@")
  const [linking, setLinking] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  const handles = useRef<BlockHandlesApi>(null)

  const [sync] = useState(() => new DocSync(convex, docId, snapshot, reopen))
  const save = useSyncExternalStore(sync.subscribe, sync.getState, sync.getState)

  const [host] = useState(() => new Host())
  useEffect(() => {
    host.update({
      slots,
      people,
      upload: (file) => uploadHandlerRef.current(file),
      openBlockMenu: () => handles.current?.openAtCaret(),
      onEmptyChange,
      onEditorReady,
    })
  })
  const [extensions] = useState(() =>
    editorExtensions({
      placeholder,
      imagePrefix: process.env.NEXT_PUBLIC_CONVEX_URL!.replace(".cloud", ".site"),
      slots: () => host.slots,
      people: () => host.people,
      openBlockMenu: () => host.openBlockMenu(),
      openLink: () => setLinking(true),
      more: [slash.extension, mention.extension, ...imageExtensions((file) => host.upload(file)), imageReuploadExtension, sync.extension],
    }),
  )

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editable,
    autofocus: autoFocus ? "start" : false,
    content: snapshot.content,
    extensions,
    editorProps: {
      attributes: { class: "tiptap-content doc-text", role: "textbox", "aria-multiline": "true", "aria-label": "Page text" },
    },
  })

  useEffect(() => {
    if (!editor) return
    const detach = sync.attach(editor)
    let empty: boolean | null = null
    const tellEmpty = () => {
      if (editor.isEmpty === empty) return
      empty = editor.isEmpty
      host.onEmptyChange?.(empty)
    }
    editor.on("transaction", tellEmpty)
    tellEmpty()
    host.onEditorReady?.(editor)
    return () => {
      detach()
      editor.off("transaction", tellEmpty)
      host.onEditorReady?.(null)
    }
  }, [editor, sync, host])

  const { stopped } = save
  const canWrite = editable && !stopped
  useEffect(() => {
    // The saving side opens the editor again when a refusal is over; an archived page stays shut.
    const write = editable && !stopped
    if (editor && editor.isEditable !== write) editor.setEditable(write, false)
  }, [editor, editable, stopped])

  if (!editor) return <DocEditorSkeleton />
  return (
    <div ref={area} className="relative">
      <SaveNotice
        save={save}
        connected={connected}
        onReload={() => {
          sync.abandon()
          reload()
        }}
      />
      <ImageViewer editor={editor}>
        <EditorContent editor={editor} />
      </ImageViewer>
      <Outline editor={editor} area={area} />
      {canWrite ? (
        <>
          <BlockHandles ref={handles} editor={editor} area={area} />
          <TableControls editor={editor} area={area} />
          <SelectionToolbar editor={editor} linking={linking} setLinking={setLinking} />
          {slash.menu ? <SlashMenu menu={slash.menu} keyDown={slash.keyDown} pickImages={(target, count) => pickImagesWith((file) => host.upload(file))(target, count)} /> : null}
          {mention.menu ? <MentionMenu menu={mention.menu} keyDown={mention.keyDown} people={people} searchPages={searchPages} /> : null}
        </>
      ) : null}
    </div>
  )
}
