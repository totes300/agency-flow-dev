import { describe, expect, it } from "vitest"
import { uploadedImage } from "@/lib/uploaded-image"

const clerk = (payload: object) => `https://img.clerk.com/${btoa(JSON.stringify(payload))}`

describe("uploadedImage", () => {
  it("drops the picture Clerk makes up for people who have none", () => {
    expect(uploadedImage(clerk({ type: "default", iid: "ins_1", rid: "user_1", initials: "OA" }))).toBeNull()
    expect(uploadedImage(`${clerk({ type: "default", rid: "user_1" })}?width=80`)).toBeNull()
  })

  it("keeps every real picture", () => {
    const uploaded = clerk({ type: "proxy", src: "https://images.clerk.dev/uploaded/img_1" })
    for (const url of [uploaded, "https://img.clerk.com/not-base64", "https://example.com/a.png", "/a.png"]) {
      expect(uploadedImage(url)).toBe(url)
    }
  })

  it("has nothing for nobody", () => {
    expect(uploadedImage(undefined)).toBeNull()
    expect(uploadedImage("")).toBeNull()
  })
})
