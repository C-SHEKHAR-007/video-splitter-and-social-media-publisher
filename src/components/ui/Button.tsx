import type { ButtonHTMLAttributes, ReactNode } from 'react'

type Variant = 'default' | 'primary' | 'ghost'

const variants: Record<Variant, string> = {
  default: 'bg-raised border border-line hover:border-faint',
  primary: 'bg-brand-gradient text-white shadow-[0_2px_12px_rgba(39,110,253,0.35)] hover:brightness-110',
  ghost: 'hover:bg-raised',
}

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  icon?: ReactNode
}

export function Button({ variant = 'default', icon, children, className = '', ...rest }: Props) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${variants[variant]} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  )
}
