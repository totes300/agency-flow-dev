"use client"

import { useRef } from "react"
import Image from "next/image"
import { ImageIcon, Trash2Icon, UploadIcon } from "lucide-react"
import { toast } from "sonner"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { validateLogoFile } from "@/lib/file-upload"
import { getInitials } from "@/lib/format"

const TILE =
  "surface-float relative flex size-13 shrink-0 items-center justify-center overflow-hidden rounded-xl text-base font-semibold transition-colors hover:bg-muted focus-ring disabled:pointer-events-none"

/** The logo in the client form: a press uploads one, with a logo it offers to replace or remove it. */
export function ClientLogoButton({
  name,
  logoUrl,
  uploading,
  onSelect,
  onRemove,
}: {
  name: string
  logoUrl: string | null
  uploading: boolean
  onSelect: (file: File) => void
  onRemove: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const choose = () => input.current?.click()

  function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    const problem = validateLogoFile(file)
    if (problem) toast.error(problem)
    else onSelect(file)
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".png,.jpg,.jpeg,.svg"
        onChange={handleFile}
        className="hidden"
        aria-label="Logo file"
      />
      {logoUrl ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="Change logo" disabled={uploading} className={TILE}>
              {uploading ? (
                <Spinner className="text-muted-foreground" />
              ) : (
                <Image src={logoUrl} alt="" fill sizes="52px" className="object-contain" />
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={choose}>
              <UploadIcon />
              Replace logo
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={onRemove}>
              <Trash2Icon />
              Remove logo
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <button
          type="button"
          aria-label="Upload logo"
          title="PNG, JPG or SVG, up to 2 MB"
          onClick={choose}
          className={TILE}
        >
          {name.trim() ? getInitials(name.trim()) : <ImageIcon className="size-5 text-subtle-foreground" />}
        </button>
      )}
    </>
  )
}
