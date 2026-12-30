"use client"

import { useId, useState } from "react"
import { useAction } from "convex/react"
import { CheckIcon, CopyIcon } from "lucide-react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { useEditorContext, type EditorContextValue } from "@/components/workflows/editor-context"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { REQUEST_PREFIX } from "@/convex/workflows/model"
import { formatRelativeTime } from "@/lib/format"
import { useNow } from "@/lib/hooks/use-now"
import { toastError } from "@/lib/toast-helpers"

type Request = NonNullable<EditorContextValue["request"]>

const example = (url: string) => `curl -X POST '${url}' \\
  -H 'Content-Type: application/json' \\
  -d '{"customer": {"name": "Anna"}}'`

/** The address something outside calls, how to call it, and what came last. */
export function RequestAddress() {
  const id = useId()
  const { request, workflowId } = useEditorContext()
  const makeAddress = useAction(api.workflows.newAddress)
  const [isMaking, setIsMaking] = useState(false)
  /** Made here, so the focus goes from its button to the address. */
  const [isMine, setIsMine] = useState(false)
  const [isAsking, setIsAsking] = useState(false)
  const make = async () => {
    if (isMaking) return
    setIsMaking(true)
    setIsMine(true)
    try {
      await makeAddress({ id: workflowId })
    } catch (error) {
      toastError(error, "Could not make an address")
    } finally {
      setIsMaking(false)
    }
  }
  if (!request) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-ui text-muted-foreground">The workflow gets an address of its own. When another app or a server calls it, the workflow starts.</p>
        <Button size="sm" aria-busy={isMaking} onClick={() => void make()}>
          {isMaking ? <Spinner /> : null}
          Create the address
        </Button>
      </div>
    )
  }
  return (
    <>
      <Field>
        <FieldLabel htmlFor={id}>Address</FieldLabel>
        <InputGroup className="bg-muted">
          <InputGroupInput id={id} autoFocus={isMine} readOnly value={request.url} className="font-mono" onFocus={(event) => event.target.select()} />
          <InputGroupAddon align="inline-end">
            <CopyButton key={request.url} text={request.url} />
          </InputGroupAddon>
        </InputGroup>
        <FieldDescription>For another app or a server. Whoever has it can start the workflow, so keep it out of web pages, where everybody could read it.</FieldDescription>
      </Field>
      <Button variant="outline" size="sm" className="self-start" aria-busy={isMaking} onClick={() => setIsAsking(true)}>
        {isMaking ? <Spinner /> : null}
        New address
      </Button>
      <section aria-label="Example" className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Example</h3>
        <p className="text-ui text-muted-foreground">Send JSON with a POST request. Here “customer.name” becomes a field.</p>
        <pre tabIndex={0} aria-label="Example request" className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs focus-ring">
          {example(request.url)}
        </pre>
      </section>
      <LastRequest request={request} />
      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Make a new address?"
        description="The old one stops at once. Change it everywhere it is used, or nothing starts from there."
        confirmLabel="Make a new one"
        variant="destructive"
        onConfirm={() => void make()}
      />
    </>
  )
}

function CopyButton({ text }: { text: string }) {
  const [isCopied, setIsCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setIsCopied(true)
    } catch {
      toast.error("Couldn’t copy. Select the address and copy it by hand.")
    }
  }
  return (
    <InputGroupButton size="icon-xs" aria-label={isCopied ? "Copied" : "Copy the address"} onClick={() => void copy()}>
      {isCopied ? <CheckIcon /> : <CopyIcon />}
    </InputGroupButton>
  )
}

function LastRequest({ request: { sample, receivedAt } }: { request: Request }) {
  const now = useNow()
  return (
    <section aria-label="Last request" aria-live="polite" className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">Last request</h3>
      {receivedAt === null ? (
        <p className="text-ui text-muted-foreground">Nothing has come in yet. Send one to see its fields here. It works before you publish too, and starts nothing then.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">Received {formatRelativeTime(receivedAt, Math.max(now, receivedAt))}</p>
          {!sample?.length ? (
            <p className="text-ui text-muted-foreground">It had no fields to use.</p>
          ) : (
            <dl className="flex max-h-60 flex-col gap-2 overflow-y-auto rounded-lg bg-muted-subtle p-3 text-ui">
              {sample.map(({ key, value }) => (
                <div key={key} className="flex flex-col">
                  <dt className="text-xs break-words text-muted-foreground">{key.slice(REQUEST_PREFIX.length)}</dt>
                  <dd className="line-clamp-3 break-words">{value || "(empty)"}</dd>
                </div>
              ))}
            </dl>
          )}
        </>
      )}
    </section>
  )
}
