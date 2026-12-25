/** 👀 on the comment that asked: the agent has started on it. Not a reaction, nobody can click it. */
export function RunSeen({ name }: { name: string }) {
  return (
    <span role="img" aria-label={`${name} has seen this`} title={`${name} has seen this`} className="text-xs">
      👀
    </span>
  )
}
