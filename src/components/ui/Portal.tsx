import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * Renders into <body>. Dialogs and drawers go through it: a frosted parent (backdrop-filter, .glass)
 * would otherwise become the box their `position: fixed` is measured from, trapping them inside it.
 */
export function Portal({ children }: { children: ReactNode }) {
  return createPortal(children, document.body)
}
