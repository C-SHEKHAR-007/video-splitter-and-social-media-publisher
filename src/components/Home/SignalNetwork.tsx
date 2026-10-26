import { useId, type ReactNode } from 'react'
import { Clapperboard } from 'lucide-react'
import { iconUrl } from '../Brand/brand'

// Node centres in the 300×300 drawing; the HTML nodes sit at the same spots in percent.
const STUDIO = { x: 40, y: 150 }
const CORE = { x: 150, y: 150 }
const FB = { x: 252, y: 82 }
const IG = { x: 252, y: 218 }

const IN = `M${STUDIO.x + 24} ${STUDIO.y} C 92 150, 100 150, ${CORE.x - 34} ${CORE.y}`
const TO_FB = `M${CORE.x + 34} ${CORE.y} C 210 150, 206 ${FB.y}, ${FB.x - 26} ${FB.y}`
const TO_IG = `M${CORE.x + 34} ${CORE.y} C 210 150, 206 ${IG.y}, ${IG.x - 26} ${IG.y}`

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * Home's hero visual: parts travel from Studio into Reel Studio and out to Facebook and Instagram,
 * labelled with the next real post time on each. Wires and packets are SVG; the nodes are HTML on top.
 */
export function SignalNetwork({ facebook, instagram }: { facebook: string; instagram: string }) {
  const id = useId().replace(/:/g, '')
  const moving = !still()
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[360px] select-none" aria-hidden="true">
      <div className="absolute inset-[28%] rounded-full bg-accent/25 blur-3xl" />
      <svg viewBox="0 0 300 300" fill="none" className="absolute inset-0 h-full w-full">
        <defs>
          <linearGradient id={`${id}-in`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#8b5cf6" stopOpacity="0.15" />
            <stop offset="1" stopColor="#8b5cf6" stopOpacity="0.7" />
          </linearGradient>
          <linearGradient id={`${id}-fb`} x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#8b5cf6" stopOpacity="0.6" />
            <stop offset="1" stopColor="#1877f2" stopOpacity="0.8" />
          </linearGradient>
          <linearGradient id={`${id}-ig`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#8b5cf6" stopOpacity="0.6" />
            <stop offset="1" stopColor="#e1306c" stopOpacity="0.8" />
          </linearGradient>
          <radialGradient id={`${id}-pkt`}>
            <stop offset="0" stopColor="#ffffff" />
            <stop offset="0.35" stopColor="#22d3ee" />
            <stop offset="1" stopColor="#22d3ee" stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* Faint orbit guides behind everything. */}
        <circle
          cx="150"
          cy="150"
          r="118"
          stroke="var(--color-fg)"
          strokeOpacity="0.07"
          strokeDasharray="2 6"
        />
        <circle cx="150" cy="150" r="70" stroke="var(--color-fg)" strokeOpacity="0.07" />

        <path d={IN} stroke={`url(#${id}-in)`} strokeWidth="2" />
        <path d={TO_FB} stroke={`url(#${id}-fb)`} strokeWidth="2" />
        <path d={TO_IG} stroke={`url(#${id}-ig)`} strokeWidth="2" />
        {/* The wires carry a slow dash flow even without packets. */}
        {[IN, TO_FB, TO_IG].map((d) => (
          <path
            key={d}
            d={d}
            stroke="var(--color-fg)"
            strokeOpacity="0.3"
            strokeWidth="1"
            strokeDasharray="2 10"
            className={moving ? 'wire-flow' : ''}
          />
        ))}
        {moving && (
          <g fill={`url(#${id}-pkt)`}>
            <Packet path={IN} dur={2.4} begin={0} />
            <Packet path={IN} dur={2.4} begin={1.2} />
            <Packet path={TO_FB} dur={2.6} begin={0.7} r={6} />
            <Packet path={TO_IG} dur={2.6} begin={2} r={6} />
          </g>
        )}
      </svg>

      <Node at={STUDIO} label="Studio" ring="ring-accent/50" pulse="node-pulse-violet">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-raised text-accent-fg">
          <Clapperboard size={19} strokeWidth={1.8} />
        </span>
      </Node>

      <div
        className="absolute flex items-center justify-center"
        style={{ left: '50%', top: '50%', width: '23%', height: '23%', transform: 'translate(-50%, -50%)' }}
      >
        <div className="pulse-glow flex h-full w-full items-center justify-center rounded-[28%] bg-[radial-gradient(circle_at_30%_25%,var(--color-raised),var(--color-app))]">
          <img src={iconUrl} alt="" className="h-[64%] w-[64%] object-contain" draggable={false} />
        </div>
      </div>

      <Node
        at={FB}
        label="Facebook"
        when={facebook}
        ring="ring-[#1877f2]/60"
        pulse="node-pulse-blue"
        labelAbove
      >
        <FacebookLogo />
      </Node>
      <Node at={IG} label="Instagram" when={instagram} ring="ring-[#e1306c]/60" pulse="node-pulse-pink">
        <InstagramLogo />
      </Node>
    </div>
  )
}

function Packet({ path, dur, begin, r = 7 }: { path: string; dur: number; begin: number; r?: number }) {
  return (
    <circle r={r}>
      <animateMotion dur={`${dur}s`} begin={`${begin}s`} repeatCount="indefinite" path={path} />
    </circle>
  )
}

/** A circular node at a drawing position, with its name (and next time) beneath or above. */
function Node(props: {
  at: { x: number; y: number }
  label: string
  when?: string
  ring: string
  pulse: string
  labelAbove?: boolean
  children: ReactNode
}) {
  const caption = (
    <span className="flex flex-col items-center whitespace-nowrap leading-tight">
      <span className="text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted">{props.label}</span>
      {props.when && <span className="digits text-[10.5px] font-semibold text-accent-fg">{props.when}</span>}
    </span>
  )
  return (
    <div
      className="absolute flex flex-col items-center gap-1.5"
      style={{
        left: `${(props.at.x / 300) * 100}%`,
        top: `${(props.at.y / 300) * 100}%`,
        transform: props.labelAbove ? 'translate(-50%, calc(-100% + 22px))' : 'translate(-50%, -22px)',
      }}
    >
      {props.labelAbove && caption}
      <span className={`relative rounded-full ring-1 ${props.ring} ${props.pulse}`}>{props.children}</span>
      {!props.labelAbove && caption}
    </div>
  )
}

/** Facebook's logo: the white "f" in the blue circle (Simple Icons, CC0). */
function FacebookLogo() {
  return (
    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-raised">
      <svg viewBox="0 0 24 24" width="26" height="26">
        <circle cx="12" cy="12" r="10.5" fill="#fff" />
        <path
          fill="#1877F2"
          d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"
        />
      </svg>
    </span>
  )
}

/** Instagram's glyph: rounded square, lens and flash, in its gradient. */
function InstagramLogo() {
  const id = useId().replace(/:/g, '')
  return (
    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-raised">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none">
        <defs>
          <radialGradient id={id} cx="0.3" cy="1.07" r="1.3">
            <stop offset="0" stopColor="#fdf497" />
            <stop offset="0.05" stopColor="#fdf497" />
            <stop offset="0.45" stopColor="#fd5949" />
            <stop offset="0.6" stopColor="#d6249f" />
            <stop offset="0.9" stopColor="#285aeb" />
          </radialGradient>
        </defs>
        <rect x="2" y="2" width="20" height="20" rx="6" fill={`url(#${id})`} />
        <rect x="5.4" y="5.4" width="13.2" height="13.2" rx="4" stroke="#fff" strokeWidth="1.7" />
        <circle cx="12" cy="12" r="3.2" stroke="#fff" strokeWidth="1.7" />
        <circle cx="16.3" cy="7.7" r="1" fill="#fff" />
      </svg>
    </span>
  )
}
