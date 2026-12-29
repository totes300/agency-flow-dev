/** A message as it was or will be sent. */
export function MessageText({ subject, text }: { subject?: string | null; text: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-muted-subtle px-3 py-2 text-ui break-words">
      {subject ? <p className="font-medium">{subject}</p> : null}
      <p className="whitespace-pre-wrap">{text}</p>
    </div>
  )
}
