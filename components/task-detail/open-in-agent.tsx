"use client"

import { ChevronDownIcon, CopyIcon, SquareTerminalIcon } from "lucide-react"
import { toast } from "sonner"
import { AGENT_APPS, useAgentApp, watchForApp } from "@/components/task-detail/agent-apps"
import { agentPrompt } from "@/components/task-detail/agent-prompt"
import type { TaskDetailDTO } from "@/components/task-detail/use-task-detail"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useIsMobile } from "@/lib/hooks/use-is-mobile"
import { toastError } from "@/lib/toast-helpers"

async function copyPrompt(prompt: string) {
  try {
    await navigator.clipboard.writeText(prompt)
    toast.success("Prompt copied")
  } catch {
    toastError(new Error("Clipboard access denied"), "Failed to copy")
  }
}

/**
 * "Open in Claude" in the head of an open task: a new chat with the prompt
 * filled in, or the prompt to paste into a chat or project that exists. The
 * menu only changes where the button leads. Phones have no such apps to open,
 * so they get the copy alone.
 */
export function OpenInAgent({ task }: { task: Pick<TaskDetailDTO, "_id" | "identifier" | "projectId" | "archivedAt"> }) {
  const [app, choose] = useAgentApp(task.projectId ?? "none")
  const isMobile = useIsMobile()
  const { identifier } = task
  if (!identifier || task.archivedAt !== null) return null
  const prompt = agentPrompt({ id: task._id, identifier })

  if (isMobile) {
    return (
      // An icon like its neighbours: with words it pushes the task's key under the timer.
      <Button variant="ghost" size="icon-xs" onClick={() => void copyPrompt(prompt)} aria-label="Copy prompt" title="Copy the prompt for an agent">
        <CopyIcon />
      </Button>
    )
  }

  const label = `Open in ${app.name}`
  return (
    <div role="group" aria-label="Work on it with an agent" className="mx-1 flex shrink-0">
      <Button asChild variant="outline" size="xs" className="rounded-r-none">
        <a
          href={app.link(prompt)}
          title={`${label}: a new chat with the prompt filled in`}
          aria-label={label}
          onClick={() =>
            watchForApp(() =>
              toast(`${app.name} did not open`, {
                description: "It has to be installed on this computer. You can paste the prompt instead.",
                action: { label: "Copy the prompt", onClick: () => void copyPrompt(prompt) },
              }),
            )
          }
        >
          <SquareTerminalIcon />
          <span className="@max-[520px]:hidden">{label}</span>
        </a>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="xs" className="-ml-px rounded-l-none px-1" aria-label="Where to open it">
            <ChevronDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Open in</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={app.id} onValueChange={choose}>
            {AGENT_APPS.map(({ id, name }) => (
              <DropdownMenuRadioItem key={id} value={id}>{name}</DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => void copyPrompt(prompt)}>
            <CopyIcon />
            <span className="flex flex-col">
              Copy the prompt
              <span className="text-xs text-muted-foreground">For a project or chat you already have</span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
