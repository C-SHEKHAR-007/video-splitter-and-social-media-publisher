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
      className={`pointer-events-none fixed top-14 left-1/2 z-[70] flex -translate-x-1/2 animate-toast-in items-center gap-2 rounded-xl border px-3.5 py-2.5 shadow-2xl shadow-black/50 backdrop-blur-xl ${
        notice.tone === 'warn'
          ? 'border-warn/40 bg-[#2a2210]/90 text-warn'
          : 'border-line/80 bg-panel/90 text-fg'
      }`}
    >
      <span className={`status-dot ${notice.tone === 'warn' ? 'text-warn' : 'text-ok'}`} />
      {notice.text}
    </div>
  )
}
