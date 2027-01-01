"use client"

import { useState, useRef, useCallback } from "react"
import { useAction, useQuery, useMutation } from "convex/react"
import { useConvexAuth } from "convex/react"
import { useOrganization } from "@clerk/nextjs"
import { api } from "@/convex/_generated/api"
import { TiptapLightbox } from "@/components/tasks/tiptap-lightbox"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { validateFile, isImageType, formatFileSize } from "@/lib/attachment"
import { formatRelativeTime } from "@/lib/format"
import { toast } from "sonner"
import { toastError } from "@/lib/toast-helpers"
import { UploadIcon, FileIcon, Trash2Icon } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"

export function TaskDetailAttachments({
  taskId,
}: {
  taskId: Id<"tasks">
}) {
  const { isAuthenticated } = useConvexAuth()
  const { membership } = useOrganization()
  const isAdmin = membership?.role === "org:admin"
  const currentUser = useQuery(api.users.current, isAuthenticated ? {} : "skip")

  const attachments = useQuery(
    api.attachments.byTask,
    isAuthenticated ? { taskId } : "skip",
  )

  const generateUploadUrl = useAction(api.fileUploads.generateUploadUrl)
  const saveAttachment = useMutation(api.attachments.save)
  const removeAttachment = useMutation(api.attachments.remove)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Id<"attachments"> | null>(null)

  const [shown, setShown] = useState({ open: false, index: 0 })
  const pictures = (attachments ?? []).flatMap(({ _id, url, mimeType, fileName }) => (url && isImageType(mimeType) ? [{ id: _id, src: url, name: fileName }] : []))
  const openPicture = (id: Id<"attachments">) => setShown({ open: true, index: pictures.findIndex((picture) => picture.id === id) })

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    const fileArray = Array.from(files)
    if (fileArray.length === 0) return

    setUploading(true)
    let successCount = 0

    for (const file of fileArray) {
      const error = validateFile(
        { size: file.size, type: file.type, name: file.name },
        (attachments?.length ?? 0) + successCount,
      )
      if (error) {
        toast.error(error)
        continue
      }

      try {
        const uploadUrl = await generateUploadUrl()
        const result = await fetch(uploadUrl, {
          method: "POST",
          headers: { "Content-Type": file.type },
          body: file,
        })
        if (!result.ok) {
          throw new Error(`Upload failed: ${result.status} ${result.statusText}`)
        }
        const { storageId } = await result.json()

        await saveAttachment({
          taskId,
          fileId: storageId,
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type,
        })
        successCount++
      } catch (err) {
        toastError(err, `Failed to upload ${file.name}`)
      }
    }

    if (successCount > 0) {
      toast.success(`${successCount} file${successCount > 1 ? "s" : ""} uploaded`)
    }
    setUploading(false)
    if (fileInputRef.current) fileInputRef.current.value = ""
  }, [attachments?.length, generateUploadUrl, saveAttachment, taskId])

  async function handleDelete() {
    if (!deleteTarget) return
    try {
      await removeAttachment({ id: deleteTarget })
      setDeleteTarget(null)
      toast.success("File deleted")
    } catch (err) {
      toastError(err, "Failed to delete")
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    setDragOver(false)
    if (e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Upload zone */}
      <div
        onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 transition-colors ${
          dragOver
            ? "border-primary/50 bg-primary/5"
            : "border-border-subtle hover:border-border"
        }`}
      >
        <UploadIcon className="size-5 text-subtle-foreground" />
        <p className="text-sm text-muted-foreground">
          {uploading ? "Uploading..." : "Drop files here or"}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
        >
          Browse files
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) handleFiles(e.target.files)
          }}
        />
        <p className="text-2xs text-muted-foreground">Max 10MB per file, 20 files per task</p>
      </div>

      {/* File list */}
      {attachments && attachments.length > 0 && (
        <div className="flex flex-col gap-0 overflow-hidden rounded-lg border border-border-subtle">
          {attachments.map((att) => {
            const isImage = isImageType(att.mimeType)
            const canDelete = isAdmin || (currentUser && att.userId === currentUser._id)

            return (
              <div
                key={att._id}
                className="group/att flex items-center gap-3 border-b border-border-subtle px-3 py-2 last:border-b-0 hover:bg-muted-subtle"
              >
                {/* Thumbnail or icon */}
                {isImage && att.url ? (
                  <button type="button" aria-label={`Open picture ${att.fileName}`} onClick={() => openPicture(att._id)} className="shrink-0 cursor-zoom-in rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                    <img
                      src={att.url}
                      alt=""
                      className="size-10 rounded-md object-cover"
                    />
                  </button>
                ) : (
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted-subtle">
                    <FileIcon className="size-4 text-muted-foreground" />
                  </div>
                )}

                {/* File info */}
                <div className="flex flex-1 flex-col min-w-0">
                  <a
                    href={att.url ?? "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      // A new tab is still one modifier key away.
                      if (!isImage || !att.url || e.metaKey || e.ctrlKey || e.shiftKey) return
                      e.preventDefault()
                      openPicture(att._id)
                    }}
                    className="truncate text-sm font-medium text-foreground hover:text-primary"
                  >
                    {att.fileName}
                  </a>
                  <span className="text-2xs text-muted-foreground">
                    {formatFileSize(att.fileSize)} · {att.userName} · {formatRelativeTime(att.createdAt)}
                  </span>
                </div>

                {/* Delete */}
                {canDelete && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Delete attachment"
                    onClick={() => setDeleteTarget(att._id)}
                    className="reveal shrink-0 group-hover/att:opacity-100"
                  >
                    <Trash2Icon className="text-muted-foreground" />
                  </Button>
                )}
              </div>
            )
          })}
        </div>
      )}

      <TiptapLightbox {...shown} slides={pictures} onClose={() => setShown((was) => ({ ...was, open: false }))} />

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}
        title="Delete attachment"
        description="This file will be permanently deleted."
        confirmLabel="Delete"
        variant="destructive"
        onConfirm={handleDelete}
      />
    </div>
  )
}
