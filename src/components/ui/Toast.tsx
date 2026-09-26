import { useEffect, useState } from 'react'
import { useUiStore } from '@/store/uiStore'

export function Toast() {
  const notice = useUiStore((s) => s.notice)
  const [visible, setVisible] = useState<number | null>(null)

  useEffect(() => {
    if (!notice) return
    const show = setTimeout(() => setVisible(notice.id), 0)
    const hide = setTimeout(() => setVisible((v) => (v === notice.id ? null : v)), 3000)
    return () => {
      clearTimeout(show)
      clearTimeout(hide)
    }
  }, [notice])

  if (!notice || visible !== notice.id) return null
  return (
    <div
      role="status"
      data-testid="toast"
      className={`pointer-events-none fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-md border px-3 py-2 shadow-lg ${
        notice.tone === 'warn' ? 'border-warn/40 bg-[#2a2210] text-warn' : 'border-line bg-raised text-fg'
      }`}
    >
      {notice.text}
    </div>
  )
}
