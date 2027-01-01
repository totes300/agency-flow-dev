"use client"

import { useCallback, useRef, useState } from "react"
import Lightbox, {
  useController,
  useLightboxState,
  type Slide,
} from "yet-another-react-lightbox"
import Zoom from "yet-another-react-lightbox/plugins/zoom"
import type { ZoomRef } from "yet-another-react-lightbox"
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Minus,
  Plus,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"
import "yet-another-react-lightbox/styles.css"

const MIN_ZOOM = 1
const MAX_ZOOM = 8

export type LightboxImage = {
  src: string
  alt?: string
  /** What the file is called when it is downloaded. */
  name?: string
}

type TiptapLightboxProps = {
  open: boolean
  index: number
  slides: LightboxImage[]
  onClose: () => void
}

// ─── Notion-style chrome ─────────────────────────────────────────────────────

// The chrome floats on a photo, so it is always dark: the `dark` class on it
// makes the shared components resolve to their dark tokens.
const CHROME = "dark fixed z-10000 rounded-full bg-popover text-foreground shadow-lg"

function ChromeButton({ label, ...props }: { label: string } & React.ComponentProps<typeof Button>) {
  return <Button type="button" variant="quiet" size="icon" aria-label={label} {...props} />
}

function CounterPill() {
  const { currentIndex, slides } = useLightboxState()
  if (slides.length <= 1) return null
  return (
    <div className={cn(CHROME, "pointer-events-none top-4 left-4 inline-flex h-9 items-center px-3 text-xs font-medium tabular-nums")}>
      {currentIndex + 1} / {slides.length}
    </div>
  )
}

function CaptionStrip() {
  const { currentSlide } = useLightboxState()
  const alt = (currentSlide as { alt?: string } | undefined)?.alt
  if (!alt) return null
  return (
    <div className="dark pointer-events-none fixed bottom-20 left-1/2 z-9999 max-w-[80vw] -translate-x-1/2 truncate px-4 text-center text-xs text-muted-foreground">
      {alt}
    </div>
  )
}

function BottomToolbar({
  zoom,
  zoomRef,
  onClose,
  onDownload,
}: {
  zoom: number
  zoomRef: React.RefObject<ZoomRef | null>
  onClose: () => void
  onDownload: (slide: Slide) => void
}) {
  const { currentIndex, currentSlide, slides } = useLightboxState()
  const controller = useController()
  const total = slides.length
  const hasNav = total > 1
  const atStart = currentIndex === 0
  const atEnd = currentIndex === total - 1

  const canZoomIn = zoom < MAX_ZOOM
  const canZoomOut = zoom > MIN_ZOOM

  return (
    <div
      role="toolbar"
      aria-label="Image controls"
      className={cn(CHROME, "bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-0.5 border px-1.5 py-1")}
    >
      {hasNav && (
        <>
          <ChromeButton
            label="Previous image"
            onClick={() => controller.prev()}
            disabled={atStart}
          >
            <ChevronLeft />
          </ChromeButton>
          <ChromeButton
            label="Next image"
            onClick={() => controller.next()}
            disabled={atEnd}
          >
            <ChevronRight />
          </ChromeButton>
          <Separator orientation="vertical" className="mx-1 data-vertical:h-5 data-vertical:self-auto" />
        </>
      )}
      <ChromeButton
        label="Zoom out"
        onClick={() => zoomRef.current?.zoomOut()}
        disabled={!canZoomOut}
      >
        <Minus />
      </ChromeButton>
      <Button
        type="button"
        aria-label={canZoomOut ? "Reset zoom" : "Zoom in"}
        onClick={() => {
          const z = zoomRef.current
          if (!z) return
          if (z.zoom > MIN_ZOOM) z.changeZoom(MIN_ZOOM)
          else z.zoomIn()
        }}
        variant="quiet"
        className="min-w-11 text-xs tabular-nums"
      >
        {Math.round(zoom * 100)}%
      </Button>
      <ChromeButton
        label="Zoom in"
        onClick={() => zoomRef.current?.zoomIn()}
        disabled={!canZoomIn}
      >
        <Plus />
      </ChromeButton>
      <Separator orientation="vertical" className="mx-1 data-vertical:h-5 data-vertical:self-auto" />
      <ChromeButton
        label="Download"
        onClick={() => currentSlide && onDownload(currentSlide)}
        disabled={!currentSlide}
      >
        <Download />
      </ChromeButton>
      <ChromeButton label="Close" onClick={onClose}><X /></ChromeButton>
    </div>
  )
}

// ─── Main component ──────────────────────────────────────────────────────────

export function TiptapLightbox({ open, index, slides, onClose }: TiptapLightboxProps) {
  const zoomRef = useRef<ZoomRef | null>(null)
  const [zoom, setZoom] = useState(1)

  const handleDownload = useCallback(async (slide: Slide) => {
    const { src, name } = slide as Partial<LightboxImage>
    if (!src) return
    try {
      const res = await fetch(src, { mode: "cors" })
      const blob = await res.blob()
      const objectUrl = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = objectUrl
      a.download = name || filenameFromUrl(src)
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(objectUrl)
    } catch {
      window.open(src, "_blank", "noopener,noreferrer")
    }
  }, [])

  return (
    <Lightbox
      open={open}
      close={onClose}
      slides={slides.map((s) => ({ src: s.src, alt: s.alt ?? "", name: s.name }))}
      index={index}
      plugins={[Zoom]}
      controller={{ closeOnBackdropClick: true, closeOnPullDown: true }}
      animation={{ fade: 200, swipe: 300 }}
      carousel={{ finite: true, padding: "32px", spacing: "16px" }}
      zoom={{
        ref: zoomRef,
        maxZoomPixelRatio: 4,
        zoomInMultiplier: 1.5,
        scrollToZoom: true,
        wheelZoomDistanceFactor: 100,
        doubleClickMaxStops: 2,
      }}
      on={{
        zoom: ({ zoom: z }) => setZoom(z),
        view: () => setZoom(1),
      }}
      toolbar={{ buttons: [] }}
      render={{
        buttonPrev: () => null,
        buttonNext: () => null,
        buttonClose: () => null,
        buttonZoom: () => null,
        iconClose: () => null,
        controls: () => (
          <>
            <CounterPill />
            <ChromeButton label="Close" onClick={onClose} className={cn(CHROME, "top-4 right-4")}>
              <X />
            </ChromeButton>
            <CaptionStrip />
            <BottomToolbar
              zoom={zoom}
              zoomRef={zoomRef}
              onClose={onClose}
              onDownload={handleDownload}
            />
          </>
        ),
      }}
      styles={{
        container: { backgroundColor: "var(--overlay-strong)" },
        slide: { padding: 0 },
      }}
    />
  )
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function filenameFromUrl(url: string): string {
  try {
    const u = new URL(url)
    const last = u.pathname.split("/").filter(Boolean).pop()
    if (last && last.includes(".")) return last
  } catch {
    // ignore
  }
  return "image"
}
