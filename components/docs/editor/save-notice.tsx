"use client"

import { copyText } from "@/components/docs/editor/copy-text"
import type { SaveState } from "@/components/docs/editor/doc-sync"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

/** Nothing while all is well; one quiet line while it waits; the way out when it is over. */
export function SaveNotice({ save, connected, onReload }: { save: SaveState; connected: boolean; onReload: () => void }) {
  if (save.stopped) {
    const { message, unsent } = save.stopped
    return (
      <Alert variant="warning" className="sticky top-2 z-30 mb-4 flex flex-wrap items-center gap-2">
        <AlertDescription className="min-w-48 flex-1">
          {message}
          {save.unsaved ? " Your last changes are not saved." : null}
        </AlertDescription>
        {unsent ? (
          <Button type="button" variant="outline" size="sm" onClick={() => copyText(unsent)}>
            Copy my text
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" onClick={onReload}>
          Reload the page
        </Button>
      </Alert>
    )
  }
  if (!save.unsaved || (connected && !save.failing)) return null
  return (
    <p role="status" className="sticky top-2 z-30 mb-4 w-fit rounded-md bg-muted px-2.5 py-1 text-ui text-muted-foreground">
      {connected ? "Not saved yet. Trying again…" : "You are offline. Your text is saved when you are connected again."}
    </p>
  )
}
