"use client"

import { useState } from "react"
import { InfoIcon, TriangleAlertIcon } from "lucide-react"
import { ConnectionActions } from "@/components/settings/connections/connection-actions"
import { ConnectionCard } from "@/components/settings/connections/connection-card"
import { EmailDialog } from "@/components/settings/connections/email-dialog"
import type { Connections } from "@/components/settings/connections/settings-connections"
import { Button } from "@/components/ui/button"

export function EmailConnection({ email }: { email: Connections["email"] }) {
  const [isEditing, setIsEditing] = useState(false)
  const isWorking = email !== null && !email.problem
  return (
    <>
      <ConnectionCard
        name="Email"
        connection={email}
        actions={
          <>
            <Button variant={isWorking ? "outline" : "default"} size="sm" onClick={() => setIsEditing(true)}>
              {isWorking ? "Edit" : email ? "Connect again" : "Connect email"}
            </Button>
            {email ? <ConnectionActions kind="email" isWorking={isWorking} /> : null}
          </>
        }
      >
        {email ? <EmailDetails email={email} /> : <p className="text-muted-foreground">Workflows send emails from your own address, through your Resend account.</p>}
      </ConnectionCard>
      {isEditing ? <EmailDialog email={email} onClose={() => setIsEditing(false)} /> : null}
    </>
  )
}

function EmailDetails({ email: { fromName, fromEmail, replyTo, keyMask, isVerified } }: { email: NonNullable<Connections["email"]> }) {
  const domain = fromEmail.split("@")[1]
  return (
    <>
      <p>
        From {fromName} ({fromEmail})
      </p>
      <p className="text-muted-foreground">Answers go to {replyTo ?? "the owner of the workflow"}</p>
      <p className="text-muted-foreground">
        Resend key <code className="rounded-xs bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">{keyMask}</code>
      </p>
      {isVerified === false ? (
        <p className="flex items-start gap-1.5 text-ui text-warning">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          Resend has not verified {domain} yet, so emails will not arrive. Finish that in Resend under Domains, then save this again.
        </p>
      ) : isVerified === null ? (
        <p className="flex items-start gap-1.5 text-ui text-muted-foreground">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
          This key may only send, so we cannot see whether {domain} is verified in Resend. Send a test to be sure.
        </p>
      ) : null}
    </>
  )
}
