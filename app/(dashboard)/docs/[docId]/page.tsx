import { DocPage } from "@/components/docs/doc-page"

export default async function DocsDocPage({ params }: { params: Promise<{ docId: string }> }) {
  const { docId } = await params
  return <DocPage key={docId} docId={docId} />
}
