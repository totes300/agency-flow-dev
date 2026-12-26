import { notFound } from "next/navigation"
import { FolderPage } from "@/components/docs/folder-page"
import { placeFromKey } from "@/lib/docs/places"

export default async function DocsPlacePage({ params }: { params: Promise<{ place: string[] }> }) {
  const key = (await params).place.join("/")
  const place = placeFromKey(key)
  if (!place) notFound()
  return <FolderPage key={key} place={place} />
}
