import { useEffect, useRef, useState, type ReactNode } from 'react'
import { beginTransaction, commitTransaction } from '@/store/transactions'

// Continuous edits (typing, dragging a slider, picking a colour) are grouped into one undo step:
// the transaction opens on focus/pointer-down and commits on blur/pointer-up.
const txn = {
  onFocus: beginTransaction,
  onBlur: commitTransaction,
}

/**
 * React doesn't fire onBlur when a focused field is removed (e.g. another layer is selected), so a field
 * that may still own an open transaction commits it when it unmounts.
 */
function useCommitOnUnmount(): void {
  useEffect(() => () => commitTransaction(), [])
}

const inputClass =
  'h-7 w-full min-w-0 rounded-md border border-line bg-app/70 px-2 text-[12px] text-fg transition-colors hover:border-faint/70 focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:opacity-40'

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mb-2 grid grid-cols-[84px_1fr] items-center gap-2">
      <span className="truncate text-muted">{label}</span>
      <div className="flex min-w-0 items-center gap-1.5">{children}</div>
    </div>
  )
}

export function NumberInput(props: {
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  suffix?: string
  label?: string
  testId?: string
}) {
  useCommitOnUnmount()
  const { value, onChange, min, max, step = 1 } = props
  const [draft, setDraft] = useState<string | null>(null)
  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n))
  return (
    <label className="flex min-w-0 flex-1 items-center gap-1">
      {props.label && <span className="text-[11px] text-faint">{props.label}</span>}
      <input
        type="number"
        aria-label={props.label}
        data-testid={props.testId}
        className={`${inputClass} font-mono`}
        value={draft ?? String(Math.round(value * 100) / 100)}
        step={step}
        min={min}
        max={max}
        {...txn}
        onBlur={() => {
          setDraft(null)
          commitTransaction()
        }}
        onChange={(e) => {
          setDraft(e.target.value)
          const n = Number(e.target.value)
          if (e.target.value !== '' && Number.isFinite(n)) onChange(clamp(n))
        }}
      />
      {props.suffix && <span className="text-[11px] text-faint">{props.suffix}</span>}
    </label>
  )
}

export function Slider(props: {
  value: number
  onChange: (v: number) => void
  min: number
  max: number
  step?: number
  testId?: string
}) {
  useCommitOnUnmount()
  return (
    <input
      type="range"
      data-testid={props.testId}
      className="h-7 min-w-0 flex-1 accent-accent"
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      value={props.value}
      onPointerDown={beginTransaction}
      onPointerUp={commitTransaction}
      {...txn}
      onChange={(e) => props.onChange(Number(e.target.value))}
    />
  )
}

export function ColorInput({
  value,
  onChange,
  testId,
  label,
}: {
  value: string
  onChange: (v: string) => void
  testId?: string
  /** What it colours, for screen readers ("Text colour", "Shadow colour"). */
  label?: string
}) {
  useCommitOnUnmount()
  const [draft, setDraft] = useState<string | null>(null)
  // #RRGGBB or #RRGGBBAA: the picker sets the colour and keeps the transparency; the slider sets that.
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value)
  const hex6 = m ? `#${m[1]}` : '#000000'
  const alpha = m?.[2] ? parseInt(m[2], 16) / 255 : 1
  const withAlpha = (rgb: string, a: number) =>
    a >= 0.999
      ? rgb.toUpperCase()
      : `${rgb}${Math.round(a * 255)
          .toString(16)
          .padStart(2, '0')}`.toUpperCase()
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <input
        type="color"
        aria-label={`${label ?? 'Colour'}`}
        className="h-7 w-8 shrink-0 cursor-pointer rounded border border-line bg-transparent p-0.5"
        value={hex6.toLowerCase()}
        {...txn}
        onChange={(e) => onChange(withAlpha(e.target.value, alpha))}
      />
      <input
        type="range"
        min={0}
        max={100}
        aria-label={`${label ?? 'Colour'} opacity`}
        title={`Opacity ${Math.round(alpha * 100)}%`}
        data-testid={testId ? `${testId}-alpha` : undefined}
        className="w-12 shrink-0 accent-accent"
        value={Math.round(alpha * 100)}
        onPointerDown={beginTransaction}
        onPointerUp={commitTransaction}
        {...txn}
        onChange={(e) => onChange(withAlpha(hex6, Number(e.target.value) / 100))}
      />
      <input
        className={`${inputClass} font-mono uppercase`}
        data-testid={testId}
        value={draft ?? value}
        {...txn}
        onChange={(e) => {
          setDraft(e.target.value)
          if (/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(e.target.value)) onChange(e.target.value.toUpperCase())
        }}
        onBlur={() => {
          setDraft(null)
          commitTransaction()
        }}
      />
    </div>
  )
}

export function Select<T extends string | number>(props: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  testId?: string
  label?: string
}) {
  return (
    <select
      aria-label={props.label}
      data-testid={props.testId}
      className={inputClass}
      value={String(props.value)}
      onChange={(e) => {
        const option = props.options.find((o) => String(o.value) === e.target.value)
        if (option) props.onChange(option.value)
      }}
    >
      {props.options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

export function Segmented<T extends string>(props: {
  value: T
  options: { value: T; label: ReactNode; title?: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="flex min-w-0 flex-1 rounded-lg border border-line bg-app/70 p-0.5">
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          aria-pressed={props.value === o.value}
          className={`flex h-6 flex-1 items-center justify-center rounded text-[12px] ${props.value === o.value ? 'bg-accent/15 text-fg shadow-[inset_0_0_0_1px_rgba(139,92,246,0.3)]' : 'text-muted hover:text-fg'}`}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  testId,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  testId?: string
}) {
  return (
    <label className="flex cursor-pointer items-center gap-1.5 text-muted">
      <input
        type="checkbox"
        data-testid={testId}
        className="accent-accent"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  )
}

export function TextArea(props: {
  value: string
  onChange: (v: string) => void
  testId?: string
  focusSignal?: number
}) {
  const [el, setEl] = useState<HTMLTextAreaElement | null>(null)
  // Only a focus request made after this field appeared counts; an old one must not steal focus.
  const handled = useRef(props.focusSignal ?? 0)
  useCommitOnUnmount()
  useEffect(() => {
    const signal = props.focusSignal ?? 0
    if (el && signal !== handled.current) {
      handled.current = signal
      el.focus()
      el.select()
    }
  }, [props.focusSignal, el])
  return (
    <textarea
      ref={setEl}
      data-testid={props.testId}
      rows={3}
      className="w-full resize-y rounded-md border border-line bg-app/70 px-2 py-1.5 text-[13px] text-fg transition-colors focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/20"
      value={props.value}
      {...txn}
      onChange={(e) => props.onChange(e.target.value)}
    />
  )
}
