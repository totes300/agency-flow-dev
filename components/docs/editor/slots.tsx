"use client"

import { createContext, useContext, type ReactNode } from "react"
import type { Editor } from "@tiptap/react"

/** What "Create task" was asked for. Positions are in `editor.state.doc` at that moment. */
export type TaskSource =
  /** Lines of the page (checkboxes, list lines, blocks): each becomes a task, with its open checkboxes as sub-tasks. */
  | { type: "lines"; positions: number[] }
  /** Selected words: the text stays, a tag goes after it. */
  | { type: "text"; from: number; to: number }
  /** A table row. */
  | { type: "row"; pos: number }

export type CommentTarget = { type: "text"; from: number; to: number } | { type: "image"; pos: number }

/**
 * What tasks, pages and comments put into the text. The editor knows only their
 * ids; whoever renders it gives these. Without one, the text shows a plain word
 * and the control for it is not there.
 */
export type DocEditorSlots = {
  /** The line that IS a task: checkbox, title, status, date, person. */
  renderTaskLine?: (taskId: string) => ReactNode
  /** The tag after words a task was made from. */
  renderTaskTag?: (taskId: string) => ReactNode
  /** A link to another page; looks its title up for this reader. */
  renderPage?: (docId: string) => ReactNode
  /** A click on a source number: the line of the transcript, from 1. */
  onCitation?: (line: number) => void
  /** The Comment control was used on these words or this image. */
  onComment?: (editor: Editor, target: CommentTarget) => void
  /** A click on words or an image with threads: the ids, innermost first. Settled and deleted ones are still in the text. */
  onOpenThread?: (threadIds: string[]) => void
  /** The Create task control was used. */
  createTask?: (editor: Editor, source: TaskSource) => void
}

export const DocEditorSlotsContext = createContext<DocEditorSlots>({})

export const useDocEditorSlots = () => useContext(DocEditorSlotsContext)
