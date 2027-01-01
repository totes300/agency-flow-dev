"use client"

import { useState } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import { EmptyState } from "@/components/empty-state"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Tag } from "@/components/ui/tag"
import { ContactFormModal } from "./contact-form-modal"
import { MoreHorizontalIcon, PlusIcon, PencilIcon, Trash2Icon } from "lucide-react"
import { StarNavIcon } from "@/components/icons/nav-icons"
import { toast } from "sonner"
import { toastError } from "@/lib/toast-helpers"
import type { Id, Doc } from "@/convex/_generated/dataModel"

type ContactListProps = {
  clientId: Id<"clients">
  contacts: Doc<"clientContacts">[]
}

export function ContactList({ clientId, contacts }: ContactListProps) {
  const removeContact = useMutation(api.clientContacts.remove)
  const setPrimary = useMutation(api.clientContacts.setPrimary)

  const [createOpen, setCreateOpen] = useState(false)
  const [editingContact, setEditingContact] = useState<Doc<"clientContacts"> | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Doc<"clientContacts"> | null>(null)

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-semibold">
          Contacts
        </h2>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setCreateOpen(true)}
        >
          <PlusIcon />
          Add
        </Button>
      </div>

      {contacts.length === 0 ? (
        <EmptyState art="addressBook" size="sm" title="No contacts yet" description="Add the first contact for this client." />
      ) : (
        <div className="divide-y">
          {contacts.map((contact) => (
            <div key={contact._id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{contact.name}</span>
                  {contact.isPrimary ? (
                    <Tag>Primary</Tag>
                  ) : null}
                </div>
                <p className="mt-0.5 truncate text-sm text-muted-foreground">
                  {[contact.email, contact.phone].filter(Boolean).join(" · ")}
                </p>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" className="shrink-0">
                    <MoreHorizontalIcon />
                    <span className="sr-only">Actions</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setEditingContact(contact)}>
                    <PencilIcon />
                    Edit
                  </DropdownMenuItem>
                  {!contact.isPrimary && (
                    <DropdownMenuItem
                      onClick={async () => {
                        try {
                          await setPrimary({ id: contact._id })
                          toast.success(`${contact.name} is now the primary contact`)
                        } catch (err) {
                          toastError(err, "Failed to set primary contact")
                        }
                      }}
                    >
                      <StarNavIcon />
                      Set as Primary
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => setDeleteTarget(contact)}
                  >
                    <Trash2Icon />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ))}
        </div>
      )}

      {/* Create contact modal */}
      <ContactFormModal
        open={createOpen}
        onOpenChange={setCreateOpen}
        clientId={clientId}
        isFirstContact={contacts.length === 0}
      />

      {/* Edit contact modal */}
      <ContactFormModal
        open={!!editingContact}
        onOpenChange={(open) => { if (!open) setEditingContact(null) }}
        clientId={clientId}
        contact={editingContact}
      />

      {/* Delete confirmation */}
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}
        title="Delete contact"
        description={`Are you sure you want to delete \u201c${deleteTarget?.name}\u201d? This action cannot be undone.`}
        confirmLabel="Delete"
        variant="destructive"
        onConfirm={async () => {
          if (deleteTarget) {
            try {
              await removeContact({ id: deleteTarget._id })
              setDeleteTarget(null)
            } catch (err) {
              toastError(err, "Failed to delete contact")
            }
          }
        }}
      />
    </div>
  )
}
