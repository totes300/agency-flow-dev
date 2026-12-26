import type { ReactNode } from "react"
import { isPlain, parse, type Json } from "@/components/docs/comments/model"
import { dateLabel, dateTitle } from "@/components/docs/editor/dates"
import { DocContent } from "@/components/docs/editor/doc-content"
import { PageLink } from "@/components/docs/tasks/task-line"

type Mark = { type: string; attrs?: Record<string, unknown> }

function marked(text: ReactNode, mark: Mark): ReactNode {
  if (mark.type === "bold") return <strong>{text}</strong>
  if (mark.type === "italic") return <em>{text}</em>
  if (mark.type === "underline") return <u>{text}</u>
  if (mark.type === "strike") return <s>{text}</s>
  if (mark.type === "code") return <code>{text}</code>
  if (mark.type === "link") {
    const href = String(mark.attrs?.href ?? "")
    return /^(https?:|mailto:)/i.test(href) ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {text}
      </a>
    ) : (
      text
    )
  }
  return text
}

function Inline({ node }: { node: Json & { marks?: Mark[] } }) {
  switch (node.type) {
    case "text":
      return (node.marks ?? []).reduce<ReactNode>(marked, node.text ?? "")
    case "hardBreak":
      return <br />
    case "mention":
      return <span className="mention">@{String(node.attrs?.label ?? "")}</span>
    case "dateMention": {
      const date = String(node.attrs?.date ?? "")
      return /^\d{4}-\d{2}-\d{2}$/.test(date) ? (
        <span className="mention" title={dateTitle(date)}>
          @{dateLabel(date, new Date())}
        </span>
      ) : (
        `@${date}`
      )
    }
    case "pageMention":
      return <PageLink docId={String(node.attrs?.docId ?? "")} />
    default:
      return null
  }
}

/** The words of a comment. What an agent wrote with lists or tables gets the page's own view. */
export function CommentBody({ content }: { content: string }) {
  const doc = parse(content)
  if (!isPlain(doc)) return <DocContent content={content} className="tiptap-content text-sm" />
  return (
    <div className="tiptap-content text-sm">
      {(doc.content ?? []).map((block, i) => (
        <p key={i}>{block.content?.length ? block.content.map((node, j) => <Inline key={j} node={node} />) : <br />}</p>
      ))}
    </div>
  )
}
