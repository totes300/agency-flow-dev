"use client"

import { useState, useCallback, useEffect, memo, type ReactNode } from "react"
import { UserAvatar } from "@/components/user-avatar"
import { AgentMark } from "@/components/agents/runs"
import { CommentAttachmentChip } from "@/components/comment-attachment-chip"
import { CommentLinkPreview } from "@/components/comment-link-preview"
import { EmojiPickerPopover } from "@/components/emoji-picker-popover"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatActivityTimestamp, formatClockTime, formatRelativeTime } from "@/lib/format"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from "@/components/ui/tooltip"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ThumbsUpIcon,
  SmilePlusIcon,
  CornerDownRightIcon,
  MoreHorizontalIcon,
  PencilIcon,
  TrashIcon,
  MessageSquareIcon,
  CircleCheckIcon,
  RotateCcwIcon,
} from "lucide-react"
import type { FeedItem } from "@/lib/task-detail"
import type { Id } from "@/convex/_generated/dataModel"
import { cn } from "@/lib/utils"

/** Extract plain text from TipTap JSON content for preview (first ~60 chars). */
function extractPreviewText(content: unknown, maxLen = 60): string {
  if (!content || typeof content !== "object") return ""
  let text = ""
  function walk(node: TiptapNode) {
    if (node.text) text += node.text
    if (Array.isArray(node.content)) node.content.forEach(walk)
    if (node.type === "paragraph" || node.type === "heading" || node.type === "listItem" || node.type === "blockquote" || node.type === "codeBlock" || node.type === "hardBreak") {
      text += " "
    }
  }
  walk(content as TiptapNode)
  const full = text.replace(/\s+/g, " ").trim()
  if (full.length <= maxLen) return full
  const cut = full.lastIndexOf(" ", maxLen)
  return full.slice(0, cut > 0 ? cut : maxLen) + "..."
}

/** Clerk default avatars contain "default" in the URL — show monogram instead */
function isDefaultAvatar(url?: string | null): boolean {
  if (!url) return true
  return url.includes("/eyJ0eXBlIjoiZGVmYXVsdCI")
}

// ─── TipTap JSON renderer ────────────────────────────────────────────────────────

type TiptapNode = {
  type?: string
  text?: string
  content?: TiptapNode[]
  attrs?: Record<string, unknown>
  marks?: { type: string; attrs?: Record<string, unknown> }[]
}

function renderTiptapContent(content: unknown): ReactNode {
  if (!content || typeof content !== "object") return null
  const doc = content as TiptapNode
  if (doc.type === "doc" && doc.content) {
    return (
      <div className="tiptap-content text-sm leading-relaxed">
        {doc.content.map((node, i) => renderNode(node, i))}
      </div>
    )
  }
  return null
}

/**
 * Read-only toggle (details node). Mirrors the editor node view's DOM so the
 * editor's toggle CSS applies; the `open` attr is the initial state.
 */
function ToggleBlock({ node }: { node: TiptapNode }) {
  const [open, setOpen] = useState(node.attrs?.open === true)
  const summary = node.content?.find((c) => c.type === "detailsSummary")
  const body = node.content?.find((c) => c.type === "detailsContent")
  return (
    <div data-type="details" className={open ? "is-open" : undefined}>
      <button
        type="button"
        aria-label={open ? "Collapse details content" : "Expand details content"}
        onClick={() => setOpen((v) => !v)}
      />
      <div>
        <summary>{summary?.content?.map((child, i) => renderNode(child, i))}</summary>
        <div data-type="detailsContent" hidden={!open}>
          {body?.content?.map((child, i) => renderNode(child, i))}
        </div>
      </div>
    </div>
  )
}

function renderNode(node: TiptapNode, key: number): ReactNode {
  if (node.type === "details") return <ToggleBlock key={key} node={node} />

  if (node.type === "paragraph") {
    const children = node.content?.map((child, i) => renderNode(child, i))
    return <p key={key} className="my-0">{children ?? <br />}</p>
  }

  if (node.type === "text") {
    let element: ReactNode = node.text ?? ""
    if (node.marks) {
      for (const mark of node.marks) {
        if (mark.type === "bold") element = <strong>{element}</strong>
        if (mark.type === "italic") element = <em>{element}</em>
        if (mark.type === "code") element = <code>{element}</code>
        if (mark.type === "underline") element = <u>{element}</u>
        if (mark.type === "strike") element = <s>{element}</s>
        if (mark.type === "highlight") {
          const color = mark.attrs?.color as string | undefined
          element = <mark style={color ? { backgroundColor: color } : undefined}>{element}</mark>
        }
        if (mark.type === "link") {
          const href = mark.attrs?.href as string | undefined
          element = <a href={href ?? "#"} target="_blank" rel="noopener noreferrer">{element}</a>
        }
      }
    }
    return <span key={key}>{element}</span>
  }

  if (node.type === "mention") {
    const label = (node.attrs?.label ?? node.attrs?.id ?? "") as string
    return (
      <span
        key={key}
        className="mention inline rounded-xs px-1 py-0.5 text-xs font-medium"
      >
        @{label}
      </span>
    )
  }

  if (node.type === "bulletList") {
    return <ul key={key}>{node.content?.map((child, i) => renderNode(child, i))}</ul>
  }
  if (node.type === "orderedList") {
    return <ol key={key}>{node.content?.map((child, i) => renderNode(child, i))}</ol>
  }
  if (node.type === "listItem") {
    return <li key={key}>{node.content?.map((child, i) => renderNode(child, i))}</li>
  }
  if (node.type === "taskList") {
    return <ul key={key} data-type="taskList">{node.content?.map((child, i) => renderNode(child, i))}</ul>
  }
  if (node.type === "taskItem") {
    const checked = node.attrs?.checked as boolean | undefined
    return (
      <li key={key} data-type="taskItem" data-checked={checked ? "true" : "false"}>
        <label><input type="checkbox" checked={checked ?? false} readOnly /></label>
        <div>{node.content?.map((child, i) => renderNode(child, i))}</div>
      </li>
    )
  }
  if (node.type === "heading") {
    const level = (node.attrs?.level as number) ?? 2
    const Tag = `h${level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6"
    return <Tag key={key}>{node.content?.map((child, i) => renderNode(child, i))}</Tag>
  }
  if (node.type === "blockquote") {
    return <blockquote key={key}>{node.content?.map((child, i) => renderNode(child, i))}</blockquote>
  }
  if (node.type === "codeBlock") {
    return <pre key={key}><code>{node.content?.map((child, i) => renderNode(child, i))}</code></pre>
  }

  if (node.type === "hardBreak") return <br key={key} />
  if (node.type === "horizontalRule") return <hr key={key} />

  if (node.type === "image") {
    const src = node.attrs?.src as string | undefined
    const alt = (node.attrs?.alt as string) ?? ""
    if (!src) return null
    return (
      <img
        key={key}
        src={src}
        alt={alt}
        className="my-2 max-h-64 max-w-full rounded-md object-contain"
        loading="lazy"
      />
    )
  }

  if (node.type === "table") {
    return (
      <table key={key} className="my-2 w-full border-collapse text-sm">
        <tbody>{node.content?.map((child, i) => renderNode(child, i))}</tbody>
      </table>
    )
  }
  if (node.type === "tableRow") {
    return <tr key={key}>{node.content?.map((child, i) => renderNode(child, i))}</tr>
  }
  if (node.type === "tableHeader") {
    return (
      <th key={key} className="border border-border-subtle bg-muted-subtle px-2 py-1 text-left font-medium">
        {node.content?.map((child, i) => renderNode(child, i))}
      </th>
    )
  }
  if (node.type === "tableCell") {
    return (
      <td key={key} className="border border-border-subtle px-2 py-1">
        {node.content?.map((child, i) => renderNode(child, i))}
      </td>
    )
  }

  if (node.content) {
    return <span key={key}>{node.content.map((child, i) => renderNode(child, i))}</span>
  }

  return null
}

// ─── Props ──────────────────────────────────────────────────────────────────────

interface ChatMessageProps {
  item: FeedItem & { kind: "comment" }
  currentUserId?: Id<"users">
  isAdmin?: boolean
  isGrouped?: boolean
  /** Previous comment is from the same user (lane line enters from above). */
  laneAbove?: boolean
  /** Next comment is from the same user (lane line continues below). */
  laneBelow?: boolean
  reactions?: Array<{
    emoji: string
    count: number
    userNames: string[]
    hasReacted: boolean
  }>
  attachments?: Array<{
    _id: string
    fileName: string
    fileSize: number
    mimeType: string
    url: string | null
  }>
  onReply: (commentId: string, userName: string) => void
  onToggleReaction: (commentId: string, emoji: string) => void
  /** False when it was not saved: what was written stays open. */
  onEdit?: (commentId: string, content: unknown) => Promise<boolean>
  onDelete?: (commentId: string) => void
  onResolve?: (commentId: string) => void
  onUnresolve?: (commentId: string) => void
}

// ─── Component ──────────────────────────────────────────────────────────────────

export const ChatMessage = memo(function ChatMessage({
  item,
  currentUserId,
  isAdmin,
  isGrouped = false,
  laneAbove = false,
  laneBelow = false,
  reactions,
  attachments,
  onReply,
  onToggleReaction,
  onEdit,
  onDelete,
  onResolve,
  onUnresolve,
}: ChatMessageProps) {
  const [isEditing, setIsEditing] = useState(false)
  const [editContent, setEditContent] = useState<unknown>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [resolvedExpanded, setResolvedExpanded] = useState(false)

  const isOwn = currentUserId && item.userId === currentUserId
  const canEdit = isOwn && onEdit
  const canDelete = (isOwn || isAdmin) && onDelete
  const isTopLevel = !item.parentCommentId
  const isResolved = Boolean(item.resolvedAt)
  const isCollapsed = isResolved && !resolvedExpanded

  const handleStartEdit = useCallback(() => {
    setEditContent(item.content)
    setIsEditing(true)
  }, [item.content])

  const handleSaveEdit = useCallback(async () => {
    if (editContent && onEdit) {
      setIsSaving(true)
      const saved = await onEdit(item.id, editContent)
      setIsSaving(false)
      if (!saved) return
    }
    setIsEditing(false)
    setEditContent(null)
  }, [editContent, onEdit, item.id])

  const handleCancelEdit = useCallback(() => {
    setIsEditing(false)
    setEditContent(null)
  }, [])

  // ── Collapsed resolved comment ──────────────────────────────────────────────
  if (isCollapsed) {
    return (
      <div
        id={`comment-${item.id}`}
        role="button"
        tabIndex={0}
        aria-expanded={false}
        className="group/msg relative mt-5 mb-3 first:mt-0 cursor-pointer transition-colors"
        onClick={() => setResolvedExpanded(true)}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setResolvedExpanded(true) } }}
      >
        {/* Hover toolbar — reply + re-open */}
        <div className="absolute top-0 right-1 z-10 flex items-center gap-0.5 reveal rounded-lg surface-float px-1 py-0.5 transition-opacity duration-100 group-hover/msg:opacity-100">
          <Button
            type="button"
            onClick={(e) => { e.stopPropagation(); onReply(item.id, item.userName ?? "Someone") }}
            aria-label="Reply"
            variant="quiet"
            size="icon-xs"
          >
            <MessageSquareIcon />
          </Button>
          {onUnresolve && (
            <Button
              type="button"
              onClick={(e) => { e.stopPropagation(); onUnresolve(item.id) }}
              aria-label="Re-open"
              variant="quiet"
              size="icon-xs"
            >
              <RotateCcwIcon />
            </Button>
          )}
        </div>

        {/* Line 1: avatar + name + preview */}
        <div className="flex items-center gap-2">
          <UserAvatar
            size="sm"
            name={item.userName ?? "?"}
            imageUrl={isDefaultAvatar(item.userImageUrl) ? null : item.userImageUrl}
            isAgent={item.isAgent}
            className="opacity-50"
          />
          <span className="text-ui font-semibold text-foreground opacity-50">
            {item.userName}
          </span>
          <span className="truncate text-ui text-muted-foreground">
            &ldquo;{extractPreviewText(item.content)}&rdquo;
          </span>
        </div>

        {/* Line 2: resolved badge */}
        {item.resolvedByName && (
          <div className="mt-1 flex items-center gap-1 pl-8 text-2xs font-medium text-primary">
            <CircleCheckIcon className="size-3.5" strokeWidth={2} />
            Resolved by {item.resolvedByName} · {formatRelativeTime(item.resolvedAt!)}
          </div>
        )}
      </div>
    )
  }

  // ── Normal / expanded comment ─────────────────────────────────────────────
  return (
    <div
      id={`comment-${item.id}`}
      className={cn(
        "group/msg relative px-0 transition-colors",
        isGrouped
          ? "mt-1"
          : "mt-5 first:mt-0",
      )}
    >
      {/* Floating action toolbar — Slack-style pill, top-right */}
      {!isEditing && (
        <div className="absolute top-0 right-1 z-10 flex items-center gap-0.5 reveal rounded-lg surface-float px-1 py-0.5 transition-opacity duration-100 group-hover/msg:opacity-100">
          {isResolved ? (
            <>
              <Button
                type="button"
                onClick={() => onReply(item.id, item.userName ?? "Someone")}
                aria-label="Reply"
                variant="quiet"
                size="icon-xs"
              >
                <MessageSquareIcon />
              </Button>
              {onUnresolve && (
                <Button
                  type="button"
                  onClick={() => onUnresolve(item.id)}
                  aria-label="Re-open"
                  variant="quiet"
                  size="icon-xs"
                >
                  <RotateCcwIcon />
                </Button>
              )}
            </>
          ) : (
            <>
              <Button
                type="button"
                onClick={() => onToggleReaction(item.id, "\u{1F44D}")}
                aria-label="Toggle thumbs up reaction"
                variant="quiet"
                size="icon-xs"
              >
                <ThumbsUpIcon />
              </Button>
              <EmojiPickerPopover
                onSelect={(emoji) => onToggleReaction(item.id, emoji)}
              >
                <Button
                  type="button"
                  aria-label="Add reaction"
                  variant="quiet"
                  size="icon-xs"
                >
                  <SmilePlusIcon />
                </Button>
              </EmojiPickerPopover>
              <Button
                type="button"
                onClick={() => onReply(item.id, item.userName ?? "Someone")}
                aria-label="Reply"
                variant="quiet"
                size="icon-xs"
              >
                <MessageSquareIcon />
              </Button>
              {isTopLevel && onResolve && (
                <Button
                  type="button"
                  onClick={() => onResolve(item.id)}
                  aria-label="Resolve"
                  variant="quiet"
                  size="icon-xs"
                  className="hover:bg-primary/10 hover:text-primary"
                >
                  <CircleCheckIcon />
                </Button>
              )}
              {(canEdit || canDelete) && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="quiet" size="icon-xs" aria-label="Comment actions">
                      <MoreHorizontalIcon />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-32">
                    {canEdit && (
                      <DropdownMenuItem onClick={handleStartEdit}>
                        <PencilIcon />
                        Edit
                      </DropdownMenuItem>
                    )}
                    {canDelete && (
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => onDelete!(item.id)}
                      >
                        <TrashIcon />
                        Delete
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </>
          )}
        </div>
      )}

      <div>
        {/* Header row: avatar + name + time */}
        {!isGrouped && (
          <div className="flex items-center gap-2 mb-1">
            <UserAvatar
              size="sm"
              name={item.userName ?? "?"}
              imageUrl={isDefaultAvatar(item.userImageUrl) ? null : item.userImageUrl}
              isAgent={item.isAgent}
            />
            <span className="text-ui font-semibold text-foreground">
              {item.userName}
            </span>
            {/* An agent says it is one; its app would only repeat that. */}
            {item.isAgent ? (
              <AgentMark />
            ) : item.viaName ? (
              <span className="text-xs text-muted-foreground">via {item.viaName}</span>
            ) : null}
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="text-xs text-muted-foreground">
                  {formatClockTime(item.createdAt)}
                </span>
              </TooltipTrigger>
              <TooltipContent side="top">
                <span className="text-xs">{formatActivityTimestamp(item.createdAt)}</span>
              </TooltipContent>
            </Tooltip>
            {item.updatedAt && item.updatedAt !== item.createdAt && (
              <span className="text-3xs text-muted-foreground">(edited)</span>
            )}
          </div>
        )}

        {/* Content */}
        <div className="min-w-0 max-w-205 overflow-hidden break-words pl-8">
          {/* Reply label */}
          {item.parentCommentId && (
            <button
              type="button"
              onClick={() => {
                const el = document.getElementById(`comment-${item.parentCommentId}`)
                if (el) {
                  el.scrollIntoView({ behavior: "smooth", block: "center" })
                  el.classList.remove("comment-highlight")
                  void el.offsetWidth
                  el.classList.add("comment-highlight")
                }
              }}
              className="flex max-w-full items-center gap-1 rounded-xs text-2xs text-muted-foreground focus-ring transition-colors hover:text-foreground"
            >
              <CornerDownRightIcon className="size-3 shrink-0" />
              <span className="truncate">
                replied to{" "}
                {item.parentPreview
                  ? `"${item.parentPreview}"`
                  : (item.parentUserName ?? "someone")}
              </span>
            </button>
          )}

          {/* Body */}
          <div>
            {isEditing ? (
              <ChatEditArea
                content={editContent}
                onChange={setEditContent}
                onSave={() => void handleSaveEdit()}
                isSaving={isSaving}
                onCancel={handleCancelEdit}
              />
            ) : (
              <div className="text-sm leading-relaxed text-foreground">
                {renderTiptapContent(item.content)}
              </div>
            )}
          </div>

          {/* Attachments */}
          {!isEditing && attachments && attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pb-1">
              {attachments.map((att) => (
                <CommentAttachmentChip
                  key={att._id}
                  fileName={att.fileName}
                  fileSize={att.fileSize}
                  mimeType={att.mimeType}
                  url={att.url}
                />
              ))}
            </div>
          )}

          {/* Link previews */}
          {!isEditing && <CommentLinkPreview content={item.content} />}

          {/* Reaction badges */}
          {!isEditing && reactions && reactions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pb-1">
              <TooltipProvider>
                {reactions.map((r) => (
                  <Tooltip key={r.emoji}>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        shape="pill"
                        aria-pressed={r.hasReacted}
                        onClick={() => onToggleReaction(item.id, r.emoji)}
                      >
                        <span>{r.emoji}</span>
                        <span>{r.count}</span>
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top">
                      <span className="text-xs">{r.userNames.join(", ")}</span>
                    </TooltipContent>
                  </Tooltip>
                ))}
              </TooltipProvider>
            </div>
          )}

          {/* Resolved tag — bottom of expanded view */}
          {isResolved && item.resolvedByName && (
            <Button
              type="button"
              onClick={() => setResolvedExpanded(false)}
              variant="link"
              size="inline"
              className="mt-2 text-2xs"
            >
              <CircleCheckIcon strokeWidth={2} />
              Resolved by {item.resolvedByName} · {formatRelativeTime(item.resolvedAt!)}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
})

// ─── Inline edit area ───────────────────────────────────────────────────────────

function ChatEditArea({
  content,
  onChange,
  onSave,
  onCancel,
  isSaving,
}: {
  content: unknown
  onChange: (content: unknown) => void
  onSave: () => void
  onCancel: () => void
  isSaving: boolean
}) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [TiptapEditor, setTiptapEditor] = useState<React.ComponentType<any> | null>(null)

  useEffect(() => {
    void import("@/components/tasks/tiptap-editor").then((mod) => {
      setTiptapEditor(() => mod.TiptapEditor)
    }).catch(() => { /* dynamic import failed — keep showing skeleton */ })
  }, [])

  if (!TiptapEditor) {
    return (
      <div className="rounded-lg border border-border-subtle p-3">
        <Skeleton className="h-5 w-2/3" />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="rounded-lg border border-border-subtle focus-within:border-primary/40">
        <TiptapEditor
          content={content}
          onUpdate={onChange}
          editable={!isSaving}
          autoFocus
        />
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          onClick={onCancel}
          disabled={isSaving}
          variant="ghost"
          size="sm"
        >
          Cancel
        </Button>
        <Button
          type="button"
          onClick={onSave}
          disabled={isSaving}
          size="sm"
        >
          Save
        </Button>
      </div>
    </div>
  )
}
