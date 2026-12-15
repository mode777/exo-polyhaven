export function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error(`Missing element #${id}`)
  return element as T
}

export function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text
}

export function show(element: HTMLElement, visible = true): void {
  element.hidden = !visible
}

export function replaceChildren(element: Element, ...children: Node[]): void {
  element.replaceChildren(...children)
}

export function create<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  if (className) element.className = className
  return element
}

export const DESTINATION_STORAGE_KEY = 'com.mode777.polyhaven.destination.v1'

export function readStoredDestination(): string | null {
  try {
    const value = window.localStorage.getItem(DESTINATION_STORAGE_KEY)
    return value && value.trim().length > 0 ? value : null
  } catch {
    return null
  }
}

export function storeDestination(value: string): void {
  try {
    window.localStorage.setItem(DESTINATION_STORAGE_KEY, value)
  } catch {
    // The deployed Pages plugin shares the shell origin, so Exo runs it in an
    // opaque sandbox without storage. Localhost development is cross-origin and
    // can keep the preference. Either way, persistence is optional.
  }
}
