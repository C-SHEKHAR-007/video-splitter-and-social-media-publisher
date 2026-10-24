import type { ButtonHTMLAttributes, ReactNode } from 'react'

type Variant = 'default' | 'primary' | 'ghost'

const variants: Record<Variant, string> = {
  default:
    'border border-line bg-raised/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] hover:border-faint/70 hover:bg-raised',
  primary:
    'bg-brand-gradient text-white shadow-[0_4px_18px_-4px_rgba(139,92,246,0.65)] hover:brightness-110 hover:shadow-[0_6px_22px_-4px_rgba(139,92,246,0.8)]',
  ghost: 'hover:bg-white/[0.06]',
}

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  icon?: ReactNode
}

export function Button({ variant = 'default', icon, children, className = '', ...rest }: Props) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 ${variants[variant]} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  )
}
