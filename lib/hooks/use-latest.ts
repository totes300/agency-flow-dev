"use client"

import { useLayoutEffect, useRef, type RefObject } from "react"

/**
 * The value of the last render, for handlers that must stay the same function
 * (memoised rows, document listeners) and still see what is on screen now.
 */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value)
  useLayoutEffect(() => {
    ref.current = value
  })
  return ref
}
