import { useCallback, useEffect, useState } from "react"
import { useAction } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { isImageType, validateFile } from "@/lib/attachment"
import { toastError } from "@/lib/toast-helpers"

export type NewImage = { fileId: Id<"_storage">; fileName: string; mimeType: string }
type Picked = { file: File; preview: string; fileId: Id<"_storage"> | null }

/** The one image of a comment being written: it uploads at once, and another one takes its place. */
export function useCommentImage() {
  const generateUploadUrl = useAction(api.fileUploads.generateUploadUrl)
  const [picked, setPicked] = useState<Picked | null>(null)
  const preview = picked?.preview
  useEffect(() => (preview ? () => URL.revokeObjectURL(preview) : undefined), [preview])

  const attach = useCallback(
    async (file: File) => {
      const problem = isImageType(file.type) ? validateFile(file, 0) : "Only an image can go into a comment"
      if (problem) return void toastError(null, problem)
      const preview = URL.createObjectURL(file)
      setPicked({ file, preview, fileId: null })
      try {
        const response = await fetch(await generateUploadUrl(), { method: "POST", headers: { "Content-Type": file.type }, body: file })
        if (!response.ok) throw new Error(`Upload failed: ${response.status}`)
        const { storageId } = (await response.json()) as { storageId: Id<"_storage"> }
        setPicked((now) => (now?.preview === preview ? { ...now, fileId: storageId } : now))
      } catch (error) {
        toastError(error, "The image could not be uploaded")
        setPicked((now) => (now?.preview === preview ? null : now))
      }
    },
    [generateUploadUrl],
  )
  const clear = useCallback(() => setPicked(null), [])
  const image: NewImage | undefined = picked?.fileId ? { fileId: picked.fileId, fileName: picked.file.name, mimeType: picked.file.type } : undefined
  return { picked, image, uploading: picked !== null && picked.fileId === null, attach, clear }
}
