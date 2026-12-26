"use client"

import { Extension, type Editor } from "@tiptap/core"
import FileHandler from "@tiptap/extension-file-handler"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import { insertBlocks } from "@/components/docs/editor/blocks"
import { toastError } from "@/lib/toast-helpers"

export type ImagePicker = (editor: Editor, count: 1 | 2) => void
export type Upload = (file: File) => Promise<string>

const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]

/** An image this narrow leaves room for another beside it. */
export const HALF_WIDTH = 335

type UploadMeta = { add: { id: string; pos: number; count: number } } | { remove: string }
const uploadsKey = new PluginKey<DecorationSet>("docUploads")

/** Only this person sees "Uploading": the image enters the page when it is there. */
const Uploads = Extension.create({
  name: "docUploads",
  addProseMirrorPlugins: () => [
    new Plugin<DecorationSet>({
      key: uploadsKey,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, set) {
          const next = set.map(tr.mapping, tr.doc)
          const meta = tr.getMeta(uploadsKey) as UploadMeta | undefined
          if (!meta) return next
          if ("remove" in meta) return next.remove(next.find(undefined, undefined, (spec) => spec.id === meta.remove))
          const { id, pos, count } = meta.add
          const label = () => {
            const el = document.createElement("div")
            el.className = "doc-uploading"
            el.setAttribute("role", "status")
            el.textContent = count > 1 ? `Uploading ${count} images…` : "Uploading the image…"
            return el
          }
          return next.add(tr.doc, [Decoration.widget(pos, label, { id, side: 1 })])
        },
      },
      props: { decorations: (state) => uploadsKey.getState(state) },
    }),
  ],
})

export async function uploadImages(editor: Editor, files: File[], pos: number, upload: Upload, half = false): Promise<void> {
  if (files.length === 0 || !editor.isEditable) return
  const id = crypto.randomUUID()
  const $pos = editor.state.doc.resolve(Math.min(pos, editor.state.doc.content.size))
  const at = $pos.depth > 0 ? $pos.after(1) : $pos.pos
  editor.view.dispatch(editor.state.tr.setMeta(uploadsKey, { add: { id, pos: at, count: files.length } } satisfies UploadMeta))

  const done = await Promise.allSettled(files.map(upload))
  if (editor.isDestroyed) return
  const place = uploadsKey.getState(editor.state)?.find(undefined, undefined, (spec) => spec.id === id)[0]?.from
  const tr = editor.state.tr.setMeta(uploadsKey, { remove: id } satisfies UploadMeta)
  const failed = done.find((result) => result.status === "rejected")
  if (failed) toastError(failed.reason, "The image could not be uploaded")

  const images = done.flatMap((result) =>
    result.status === "fulfilled" ? [editor.schema.nodes.image.create({ src: result.value, width: half ? HALF_WIDTH : null })] : [],
  )
  if (images.length > 0 && editor.isEditable) {
    const target = place ?? tr.doc.content.size
    // The line it was asked for on goes, when it is still empty.
    const above = tr.doc.resolve(target).nodeBefore
    insertBlocks(tr, above?.type.name === "paragraph" && above.childCount === 0 ? target - 1 : target, images)
    if (tr.doc.lastChild?.type.name === "image") tr.insert(tr.doc.content.size, editor.schema.nodes.paragraph.create())
  }
  editor.view.dispatch(tr)
}

export function pickImagesWith(upload: Upload): ImagePicker {
  return (editor, count) => {
    const input = document.createElement("input")
    input.type = "file"
    input.accept = "image/*"
    input.multiple = count > 1
    input.onchange = () => {
      const files = [...(input.files ?? [])].slice(0, count)
      void uploadImages(editor, files, editor.state.selection.from, upload, files.length > 1)
    }
    input.click()
  }
}

export const imageExtensions = (upload: Upload) => [
  Uploads,
  FileHandler.configure({
    allowedMimeTypes: TYPES,
    onDrop: (editor, files, pos) => void uploadImages(editor, files, pos, upload),
    onPaste: (editor, files, html) => {
      // Text with its image in it brings the image itself; it is copied to our storage after.
      if (html && /<img\b[^>]*\bsrc=/i.test(html)) return
      void uploadImages(editor, files, editor.state.selection.from, upload)
    },
  }),
]
