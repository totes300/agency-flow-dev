/** On a touch screen a field with the focus opens the keyboard over the page, so nothing takes it by itself. */
export const isTouch = () => !!window.matchMedia?.("(pointer: coarse)").matches
