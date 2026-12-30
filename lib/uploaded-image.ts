/**
 * Clerk gives everybody a picture: without an upload it is an empty silhouette.
 * Its URL says so (`img.clerk.com/<base64 of {"type":"default",…}>`), so such a
 * person can get their initials instead.
 */
export function uploadedImage(url: string | null | undefined): string | null {
  if (!url) return null
  return isClerkPlaceholder(url) ? null : url
}

function isClerkPlaceholder(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url)
    if (hostname !== "img.clerk.com") return false
    const payload = decodeURIComponent(pathname.slice(1)).replace(/-/g, "+").replace(/_/g, "/")
    return JSON.parse(atob(payload)).type === "default"
  } catch {
    return false
  }
}
