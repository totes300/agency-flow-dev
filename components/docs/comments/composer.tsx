"use client"

import { useEffect, useRef, useState } from "react"
import { Extension, type Editor, type JSONContent } from "@tiptap/core"
import Placeholder from "@tiptap/extension-placeholder"
import { Plugin } from "@tiptap/pm/state"
import { EditorContent, useEditor } from "@tiptap/react"
import { ArrowUpIcon, AtSignIcon, ImageIcon } from "lucide-react"
import { isPlain, type Json } from "@/components/docs/comments/model"
import { useCommentImage, type NewImage } from "@/components/docs/comments/use-comment-image"
import { contentExtensions } from "@/components/docs/editor/extensions"
import { finishTypedChip, insertTypedChip } from "@/components/docs/editor/keymap"
import { MentionMenu } from "@/components/docs/editor/menus"
import { useSuggestionMenu } from "@/components/docs/editor/suggestion-menu"
import type { Person } from "@/components/docs/editor/typed-chips"
import { useSearchPages } from "@/components/docs/use-search-pages"
import { CloseNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { ALLOWED_IMAGE_TYPES } from "@/lib/attachment"
import { useWorkspaceMembers } from "@/lib/hooks/use-workspace-members"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"

const NOBODY: Person[] = []

/** What was typed and not sent, until the page is loaded again. */
const unsent = new Map<string, JSONContent>()

/** What the editor asks for when it needs it: it is created once. */
class Host {
  people: readonly Person[] = NOBODY
  menuOpen = false
  send: () => void = () => {}
  cancel?: () => void
  attach?: (file: File) => void
  onEmptyChange?: (empty: boolean) => void
  update(next: Partial<Host>) {
    Object.assign(this, next)
  }
}

/** Enter sends, Shift+Enter breaks the line, Escape leaves; the open `@` menu goes first. */
const keys = (host: Host) =>
  Extension.create({
    name: "docCommentKeys",
    priority: 1500,
    addKeyboardShortcuts: () => ({
      Enter: () => {
        host.send()
        return true
      },
      "Mod-Enter": () => {
        host.send()
        return true
      },
      Escape: () => {
        if (!host.menuOpen) host.cancel?.()
        return true
      },
    }),
    addProseMirrorPlugins: () => [
      new Plugin({
        props: {
          handleTextInput: (view, from, to, text) => insertTypedChip(view, from, to, text, host.people),
          handlePaste: (view, event, slice) => {
            const file = [...(event.clipboardData?.files ?? [])].find((f) => ALLOWED_IMAGE_TYPES.has(f.type))
            if (file && host.attach) {
              host.attach(file)
              return true
            }
            // Lists, tables and tasks come in as their words.
            const text = event.clipboardData?.getData("text/plain")
            if (!text || isPlain({ content: (slice.content.toJSON() ?? []) as Json[] })) return false
            return view.pasteText(text)
          },
        },
      }),
    ],
  })

/** Writes a comment, a reply, or changes one: words, @person, @date, @page and one image. */
export function Composer({
  id,
  docId,
  label,
  initial,
  autoFocus = false,
  onSend,
  onCancel,
  onEmptyChange,
}: {
  /** Unsent words come back under the same id. */
  id: string
  docId: string
  /** Placeholder and name of the field. */
  label: string
  /** The comment being changed; its image stays as it is. */
  initial?: string
  autoFocus?: boolean
  onSend: (content: JSONContent, image?: NewImage) => Promise<unknown>
  onCancel?: () => void
  onEmptyChange?: (empty: boolean) => void
}) {
  const people = useWorkspaceMembers() ?? NOBODY
  const searchPages = useSearchPages(docId)
  const mention = useSuggestionMenu("docCommentMention", "@")
  const { picked, image, uploading, attach, clear } = useCommentImage()
  const [busy, setBusy] = useState(false)
  const [noWords, setNoWords] = useState(!initial && !unsent.has(id))
  const files = useRef<HTMLInputElement>(null)
  const [host] = useState(() => new Host())
  const isEdit = initial !== undefined

  const [extensions] = useState(() => [...contentExtensions(), Placeholder.configure({ placeholder: label }), mention.extension, keys(host)])
  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    autofocus: autoFocus ? "end" : false,
    content: unsent.get(id) ?? (initial ? (JSON.parse(initial) as JSONContent) : null),
    extensions,
    editorProps: { attributes: { class: "inline-comment-editor tiptap-content outline-none", role: "textbox", "aria-multiline": "true", "aria-label": label } },
    onUpdate: ({ editor: e }) => {
      setNoWords(e.isEmpty)
      if (e.isEmpty) unsent.delete(id)
      else unsent.set(id, e.getJSON())
    },
  })

  const canSend = !busy && !uploading && (!noWords || !!image)
  const send = async () => {
    if (!editor || !canSend) return
    finishTypedChip(editor.view, people)
    setBusy(true)
    // What is typed now would go with the words that are being sent.
    const hadFocus = editor.isFocused
    editor.setEditable(false, false)
    // Closed and opened again before it is sent, the words must not wait there to be sent twice.
    const words = unsent.get(id)
    unsent.delete(id)
    try {
      await onSend(editor.getJSON(), image)
      if (!editor.isDestroyed) editor.commands.clearContent(true)
      clear()
    } catch (error) {
      if (words && !unsent.has(id)) unsent.set(id, words)
      toastError(error, "The comment could not be sent")
    } finally {
      setBusy(false)
      if (!editor.isDestroyed) {
        editor.setEditable(true, false)
        if (hadFocus) editor.commands.focus()
      }
    }
  }
  const cancel = () => {
    unsent.delete(id)
    onCancel?.()
  }
  useEffect(() => {
    host.update({
      people,
      menuOpen: mention.menu !== null,
      send: () => void send(),
      // Escape leaves the words for the next time; only editing starts over.
      cancel: isEdit ? cancel : onCancel,
      attach: isEdit ? undefined : (file) => void attach(file),
    })
  })
  const empty = noWords && !picked
  useEffect(() => onEmptyChange?.(empty), [empty, onEmptyChange])

  const startMention = (e: Editor) => {
    const before = e.state.selection.$from.nodeBefore
    e.chain()
      .focus()
      .insertContent(before && !/\s$/.test(before.text ?? "") ? " @" : "@")
      .run()
  }

  return (
    <div className="group/composer flex min-w-0 flex-col gap-1">
      <div className="max-h-40 min-w-0 cursor-text overflow-y-auto scrollbar-thin" onClick={() => editor?.commands.focus()}>
        <EditorContent editor={editor} />
      </div>
      {picked ? (
        <div className="relative w-fit">
          {/* eslint-disable-next-line @next/next/no-img-element -- a file on this computer */}
          <img src={picked.preview} alt={picked.file.name} className={cn("max-h-24 max-w-full rounded-md", uploading && "opacity-50")} />
          {uploading ? <Spinner className="absolute inset-0 m-auto size-4" /> : null}
          <Button variant="outline" size="icon-xs" shape="pill" className="absolute -top-2 -right-2" aria-label="Remove the image" onClick={clear}>
            <CloseNavIcon />
          </Button>
        </div>
      ) : null}
      <div className={cn("items-center justify-end gap-0.5", empty && !autoFocus && !isEdit ? "hidden group-focus-within/composer:flex" : "flex")}>
        {isEdit ? (
          <Button variant="quiet" size="xs" onClick={cancel}>
            Cancel
          </Button>
        ) : (
          <>
            <Button variant="quiet" size="icon-xs" aria-label="Attach an image" title="Attach an image" onClick={() => files.current?.click()}>
              <ImageIcon />
            </Button>
            <input
              ref={files}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (file) void attach(file)
              }}
            />
          </>
        )}
        <Button variant="quiet" size="icon-xs" aria-label="Mention" title="Mention a person, a date or a page" onClick={() => editor && startMention(editor)}>
          <AtSignIcon />
        </Button>
        <Button size="icon-xs" shape="pill" aria-label={isEdit ? "Save" : "Send"} disabled={!canSend} onClick={() => void send()}>
          {busy ? <Spinner /> : <ArrowUpIcon strokeWidth={2.5} />}
        </Button>
      </div>
      {mention.menu ? <MentionMenu menu={mention.menu} keyDown={mention.keyDown} people={people} searchPages={searchPages} /> : null}
    </div>
  )
}
