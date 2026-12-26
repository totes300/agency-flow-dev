"use client"

import { useState, useCallback, useRef, useEffect, type ReactNode } from "react"
import { useAction, useMutation, useQuery } from "convex/react"
import { useConvexAuth } from "convex/react"
import { Tiptap, useEditor, type JSONContent } from "@tiptap/react"
import { BubbleMenu } from "@tiptap/react/menus"
import StarterKit from "@tiptap/starter-kit"
import Placeholder from "@tiptap/extension-placeholder"
import Link from "@tiptap/extension-link"
import TaskList from "@tiptap/extension-task-list"
import TaskItem from "@tiptap/extension-task-item"
import Underline from "@tiptap/extension-underline"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { UserAvatar } from "@/components/user-avatar"
import { BubbleToolbar } from "@/components/tasks/editor-toolbar"
import { CommentAttachmentChip } from "@/components/comment-attachment-chip"
import { finishTypedChip } from "@/components/docs/editor/keymap"
import { useMentionSuggestion } from "@/components/tasks/use-mention-suggestion"
import { useMentionAccessGuard } from "@/components/tasks/use-mention-access-guard"
import { openQuestion, stillAsked, type OpenQuestion } from "@/components/tasks/run-placement"
import { useTaskRuns } from "@/components/tasks/use-task-runs"
import { useWorkspaceMembers } from "@/lib/hooks/use-workspace-members"
import { Button } from "@/components/ui/button"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"
import {
  AtSignIcon,
  PaperclipIcon,
  ArrowUpIcon,
  XIcon,
} from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import "./tiptap-editor.css"

// ─── Types ──────────────────────────────────────────────────────────────────────

interface PendingFile {
  fileId: string
  fileName: string
  fileSize: number
  mimeType: string
  uploading: boolean
  storageId?: string
}

interface InlineCommentInputProps {
  taskId: Id<"tasks">
  replyContext: { commentId: string; userName: string } | null
  onClearReply: () => void
  /** Fixed at the bottom of the task panel: a framed field that scrolls instead of growing without end. */
  pinned?: boolean
  /** The comment was posted. */
  onSent?: () => void
}

/** Unsent comment text per task and the question it answers, so stepping to another task and back keeps both (until reload). */
const commentDrafts = new Map<Id<"tasks">, { content: JSONContent; target: OpenQuestion | null }>()

/** "Is typing" is only a hint: nobody has to hear that it did not get through. */
const ignore = () => {}

// ─── Notion-style inline comment input ─────────────────────────────────────────

export function InlineCommentInput({
  taskId,
  replyContext,
  onClearReply,
  pinned = false,
  onSent,
}: InlineCommentInputProps) {
  const { isAuthenticated } = useConvexAuth()
  const currentUser = useQuery(api.users.current, isAuthenticated ? {} : "skip")

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([])
  const [hasContent, setHasContent] = useState(() => commentDrafts.has(taskId))
  const [isFocused, setIsFocused] = useState(false)

  const { guardMentionAccess, agentsNotAsked, renderMentionAccessDialog, taskAssigneeIds } =
    useMentionAccessGuard(taskId)
  const { mentionExtension, mentionOpenRef, renderMentionDropdown } =
    useMentionSuggestion({ taskAssigneeIds })

  // While an agent waits for this person, what they type here answers it, unless
  // they say it does not. Picking a comment to reply to comes first. What a text
  // is for is settled when it begins (`target`; null: a new comment) and stays
  // until it is sent or cleared, whatever agents do meanwhile; a draft keeps it.
  const { runs, known: runsKnown } = useTaskRuns(taskId)
  const writing = hasContent || pendingFiles.length > 0
  const [target, setTarget] = useState<OpenQuestion | null | undefined>(() => (writing ? (commentDrafts.get(taskId)?.target ?? null) : undefined))
  if (!writing && target !== undefined) setTarget(undefined)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [held, setHeld] = useState<string | null>(null)

  const waiting = openQuestion(runs)
  const offered = !replyContext && waiting && waiting.commentId !== dismissed ? waiting : null
  const question = replyContext ? null : writing ? (target ?? null) : offered
  // Answered, withdrawn or stopped while they write: said first, sent as a new comment only after that.
  const gone = question !== null && writing && !isSubmitting && runsKnown && !stillAsked(runs, question.commentId)
  const other = writing && !isSubmitting && offered?.commentId !== question?.commentId ? offered : null
  const parentCommentId = (replyContext ?? (gone ? null : question))?.commentId as Id<"comments"> | undefined

  const offeredRef = useRef(offered)
  useEffect(() => { offeredRef.current = offered })
  /** The first character or file: what was offered then is what this answers. */
  const settleTarget = useCallback(() => {
    const now = offeredRef.current
    setTarget((prev) => (prev === undefined ? now : prev))
  }, [])
  const targetRef = useRef(target)
  useEffect(() => {
    targetRef.current = target
    const draft = commentDrafts.get(taskId)
    if (draft) draft.target = target ?? null
  }, [taskId, target])

  const members = useWorkspaceMembers()
  const hasAgents = members?.some((member) => member.isAgent) ?? false
  const placeholderRef = useRef("")

  const createComment = useMutation(api.comments.create)
  const generateUploadUrl = useAction(api.fileUploads.generateUploadUrl)
  const saveAttachment = useMutation(api.commentAttachments.save)
  const setTypingMutation = useMutation(api.typingIndicators.setTyping)
  const clearTypingMutation = useMutation(api.typingIndicators.clearTyping)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const lastTypingRef = useRef(0)
  const suppressTypingRef = useRef(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  const editorRef = useRef<ReturnType<typeof useEditor>>(null)

  const editor = useEditor({
    immediatelyRender: false,
    content: commentDrafts.get(taskId)?.content,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2] },
        bulletList: { keepMarks: true, keepAttributes: false },
        orderedList: { keepMarks: true, keepAttributes: false },
      }),
      Placeholder.configure({ placeholder: () => placeholderRef.current }),
      mentionExtension,
      Link.configure({
        openOnClick: false,
        HTMLAttributes: { class: "text-primary underline cursor-pointer" },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Underline,
    ],
    onUpdate: ({ editor: e }) => {
      setHasContent(!e.isEmpty)
      if (e.isEmpty) commentDrafts.delete(taskId)
      else {
        commentDrafts.set(taskId, { content: e.getJSON(), target: targetRef.current ?? null })
        settleTarget()
      }
      if (suppressTypingRef.current) return
      const now = Date.now()
      if (now - lastTypingRef.current > 2000) {
        lastTypingRef.current = now
        void setTypingMutation({ taskId }).catch(ignore)
      }
    },
    onFocus: () => setIsFocused(true),
    editorProps: {
      attributes: {
        class: "inline-comment-editor tiptap-content focus:outline-none",
      },
      handleKeyDown: (_view, event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
          // Read the editor through a ref: this closure is captured at editor
          // CREATION time, when the `editor` state variable is still null —
          // reading it directly makes this branch silently swallow Enter.
          const ed = editorRef.current
          if (!ed) return false
          if (mentionOpenRef.current) return false
          // In a list or code Enter makes a new line; with Cmd or Ctrl it sends from there too.
          const always = event.metaKey || event.ctrlKey
          if (!always && (ed.isActive("listItem") || ed.isActive("taskItem") || ed.isActive("codeBlock"))) {
            return false
          }
          event.preventDefault()
          handleSubmitRef.current?.()
          return true
        }
        return false
      },
    },
  }, [mentionExtension])

  useEffect(() => {
    editorRef.current = editor
  }, [editor])

  useEffect(() => {
    placeholderRef.current = hasAgents ? "Comment, or @ to ask a person or an agent" : "Add a comment..."
    // The editor reads it only when something happens in it.
    if (editor) editor.view.dispatch(editor.state.tr)
  }, [editor, hasAgents])

  useEffect(() => {
    if (replyContext && editor) {
      editor.commands.focus()
      setIsFocused(true)
    }
  }, [replyContext, editor])

  useEffect(() => {
    return () => { void clearTypingMutation({ taskId }).catch(ignore) }
  }, [clearTypingMutation, taskId])

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node) &&
        !hasContent &&
        pendingFiles.length === 0 &&
        !replyContext
      ) {
        setIsFocused(false)
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [hasContent, pendingFiles.length, replyContext])

  // ─── File upload ─────────────────────────────────────────────────────────
  const handleFileSelect = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files
      if (!files || files.length === 0) return

      const maxFiles = 5
      const maxFileSize = 10 * 1024 * 1024
      if (pendingFiles.length + files.length > maxFiles) {
        toastError(null, `Maximum ${maxFiles} files per comment`)
        e.target.value = ""
        return
      }

      for (const file of Array.from(files)) {
        if (file.size > maxFileSize) {
          toastError(null, `${file.name} exceeds 10MB limit`)
          continue
        }
        const tempId = crypto.randomUUID()
        const pending: PendingFile = {
          fileId: tempId,
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type || "application/octet-stream",
          uploading: true,
        }
        setPendingFiles((prev) => [...prev, pending])
        settleTarget()

        try {
          const uploadUrl = await generateUploadUrl()
          const result = await fetch(uploadUrl, {
            method: "POST",
            headers: { "Content-Type": file.type || "application/octet-stream" },
            body: file,
          })
          if (!result.ok) {
            throw new Error(`Upload failed: ${result.status} ${result.statusText}`)
          }
          const { storageId } = (await result.json()) as { storageId: string }
          setPendingFiles((prev) =>
            prev.map((f) => (f.fileId === tempId ? { ...f, uploading: false, storageId } : f)),
          )
        } catch (err) {
          toastError(err, "Failed to upload file")
          setPendingFiles((prev) => prev.filter((f) => f.fileId !== tempId))
        }
      }

      e.target.value = ""
    },
    [generateUploadUrl, pendingFiles.length, settleTarget],
  )

  const hasPendingUploads = pendingFiles.some((f) => f.uploading)

  // ─── Submit ──────────────────────────────────────────────────────────────
  const handleSubmit = useCallback(async (opts?: { skipMentionGuard?: boolean }) => {
    if (!editor || isSubmitting || hasPendingUploads) return
    if (editor.isEmpty && pendingFiles.length === 0) return
    if (gone && held !== question.commentId) {
      setHeld(question.commentId)
      return
    }

    finishTypedChip(editor.view, members ?? [], { fullNames: true })
    const content = editor.getJSON()
    // Mentioned member without task access → confirm dialog; confirming adds
    // them as assignees and re-enters here with the guard bypassed.
    if (
      !opts?.skipMentionGuard &&
      !guardMentionAccess(content, () =>
        void handleSubmitRef.current?.({ skipMentionGuard: true }),
      )
    ) {
      return
    }

    setIsSubmitting(true)
    // What is typed now would go with the text that is being sent.
    const hadFocus = editor.isFocused
    editor.setEditable(false, false)
    const unlock = () => {
      if (editor.isDestroyed) return
      editor.setEditable(true, false)
      if (hadFocus) editor.commands.focus()
    }
    // Back on the task before it is posted, the text must not wait there to be sent twice.
    const draft = commentDrafts.get(taskId)
    commentDrafts.delete(taskId)
    let commentId: Id<"comments"> | undefined
    try {
      commentId = await createComment({
        taskId,
        content,
        parentCommentId,
      })
    } catch (err) {
      if (draft && !commentDrafts.has(taskId)) commentDrafts.set(taskId, draft)
      toastError(err, "Failed to post comment")
      setIsSubmitting(false)
      unlock()
      return
    }

    const notAsked = agentsNotAsked(content)
    if (notAsked.length > 0) toast.warning(`${notAsked.join(", ")} cannot open this task, so your comment did not reach it. Assign it first.`)

    void clearTypingMutation({ taskId }).catch(ignore)
    // They may be on another task by now: its reply and its scroll are not this comment's.
    if (mountedRef.current) {
      lastTypingRef.current = 0
      suppressTypingRef.current = true
      editor.commands.clearContent()
      suppressTypingRef.current = false
      unlock()
      setTarget(undefined)
      onClearReply()
      onSent?.()
    }

    try {
      for (const file of pendingFiles) {
        if (file.storageId) {
          await saveAttachment({
            commentId,
            fileId: file.storageId as Id<"_storage">,
            fileName: file.fileName,
            fileSize: file.fileSize,
            mimeType: file.mimeType,
          })
        }
      }
    } catch (err) {
      toastError(err, "Some attachments failed to save")
    }

    setPendingFiles([])
    setIsSubmitting(false)
    setIsFocused(false)
  }, [editor, isSubmitting, hasPendingUploads, gone, held, question, members, guardMentionAccess, agentsNotAsked, createComment, taskId, parentCommentId, pendingFiles, saveAttachment, onClearReply, onSent, clearTypingMutation])

  const handleSubmitRef = useRef<typeof handleSubmit | null>(null)
  useEffect(() => {
    // Latest-ref pattern: useEditor's config closure (Enter-to-send) must
    // stay stable across renders while still calling the current handler.
    // eslint-disable-next-line react-hooks/immutability
    handleSubmitRef.current = handleSubmit
  })

  if (!editor) return null

  const canSend = (hasContent || pendingFiles.length > 0) && !isSubmitting && !hasPendingUploads
  const showActions = isFocused || hasContent || pendingFiles.length > 0

  return (
    <Tiptap editor={editor}>
      <div
        ref={containerRef}
        className="rounded-xl border border-border bg-card px-3 py-2 transition-colors focus-within:border-ring"
      >
        {/* What this answers, and what changed about that */}
        {replyContext ? (
          <Banner onClose={onClearReply} closeLabel="Cancel reply">↩ Replying to {replyContext.userName}</Banner>
        ) : null}
        {question && !gone ? (
          <Banner
            closeLabel="Write a new comment instead"
            onClose={() => {
              setDismissed(question.commentId)
              if (writing) setTarget(null)
              editor.commands.focus()
            }}
          >
            ↩ Answering {question.userName}
          </Banner>
        ) : null}
        <div role="status">
          {gone ? (
            <Banner>
              {question.userName} no longer waits for this answer. {held === question.commentId ? "Send again to post it as a new comment." : "Your text is still here."}
            </Banner>
          ) : null}
          {other ? (
            <Banner>
              {other.userName} asks.{" "}
              <Button type="button" variant="link" size="xs" className="h-auto px-0" onClick={() => { setTarget(other); editor.commands.focus() }}>
                Answer it instead
              </Button>
            </Banner>
          ) : null}
        </div>

        {/* Single row: avatar, editor, actions. Placeholder alignment is handled in
            CSS so the typed/focused state keeps its original layout. */}
        <div
          className="flex min-h-7 cursor-text items-center gap-3"
          onClick={() => { editor.commands.focus(); setIsFocused(true) }}
        >
          <UserAvatar size="sm" name={currentUser?.name ?? "?"} imageUrl={currentUser?.imageUrl} />

          <div className={cn("flex min-h-6 min-w-0 flex-1 items-start", pinned && "max-h-40 overflow-y-auto scrollbar-thin")}>
            <Tiptap.Content className="min-w-0 flex-1" />
          </div>

          <div className={cn(
            "flex shrink-0 items-center gap-0.5 self-end transition-opacity duration-150",
            showActions ? "opacity-100" : "opacity-0 pointer-events-none",
          )}>
            <Button
              shape="pill"
              type="button"
              onClick={(e) => { e.stopPropagation(); fileInputRef.current?.click() }}
              variant="quiet"
              size="icon-sm"
              aria-label="Attach file"
            >
              <PaperclipIcon />
            </Button>
            <Button
              shape="pill"
              type="button"
              onClick={(e) => { e.stopPropagation(); insertMentionTrigger(editor) }}
              variant="quiet"
              size="icon-sm"
              aria-label="Mention someone"
            >
              <AtSignIcon />
            </Button>
            <Button
              type="button"
              onClick={(e) => { e.stopPropagation(); void handleSubmit() }}
              disabled={!canSend}
              shape="pill"
              size="icon-sm"
              aria-label="Send comment"
            >
              <ArrowUpIcon strokeWidth={2.5} />
            </Button>
          </div>
        </div>

        {/* Pending attachments */}
        {pendingFiles.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pl-9 pt-2">
            {pendingFiles.map((file) => (
              <CommentAttachmentChip
                key={file.fileId}
                fileName={file.fileName}
                fileSize={file.fileSize}
                mimeType={file.mimeType}
                url={null}
                isPending={file.uploading}
              />
            ))}
          </div>
        )}

        {/* Floating bubble menu */}
        <BubbleMenu
          updateDelay={100}
          shouldShow={() => {
            if (editor.state.selection.empty) return false
            return true
          }}
        >
          <BubbleToolbar />
        </BubbleMenu>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={handleFileSelect}
        />

        {renderMentionDropdown()}
        {renderMentionAccessDialog()}
      </div>
    </Tiptap>
  )
}

/** A quiet line above the text. */
function Banner({ children, onClose, closeLabel }: { children: ReactNode; onClose?: () => void; closeLabel?: string }) {
  return (
    <div className="mb-2 ml-8 flex items-center justify-between gap-2 rounded-md bg-muted-subtle px-3 py-1.5 text-xs text-muted-foreground">
      <span className="min-w-0 break-words">{children}</span>
      {onClose ? (
        <Button shape="pill" type="button" onClick={onClose} aria-label={closeLabel} variant="ghost" size="icon-xs">
          <XIcon />
        </Button>
      ) : null}
    </div>
  )
}

// ─── Mention trigger utility ────────────────────────────────────────────────────

function insertMentionTrigger(editor: ReturnType<typeof useEditor>) {
  if (!editor) return
  editor.commands.focus("end")

  const { state } = editor.view
  const { $from } = state.selection
  const textBefore = $from.parent.textContent.slice(0, $from.parentOffset)
  const needsSpace = textBefore.length > 0 && !textBefore.endsWith(" ") && !textBefore.endsWith("\n")

  editor.chain().insertContent(needsSpace ? " @" : "@").run()
}
