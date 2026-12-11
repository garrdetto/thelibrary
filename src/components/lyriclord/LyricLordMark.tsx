import { useId } from 'react'

export function LyricLordMark({ size = 56 }: { size?: number }) {
  const id = useId().replace(/:/g, '')
  return <svg className="ll-mark" width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={`${id}-bars`} x1="24" y1="8" x2="24" y2="36" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#d9ccff"/>
        <stop offset=".55" stopColor="#9b74ff"/>
        <stop offset="1" stopColor="#6a3fe0"/>
      </linearGradient>
      <radialGradient id={`${id}-glow`} cx="24" cy="26" r="22" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#7c4dff" stopOpacity=".32"/>
        <stop offset="1" stopColor="#7c4dff" stopOpacity="0"/>
      </radialGradient>
    </defs>
    <rect x="1" y="1" width="46" height="46" rx="13" fill="#100d18" stroke="#3a2f57"/>
    <circle cx="24" cy="26" r="22" fill={`url(#${id}-glow)`}/>
    <g stroke={`url(#${id}-bars)`} strokeWidth="3.4" strokeLinecap="round">
      <path d="M11 34V17"/>
      <path d="M17.5 34V24"/>
      <path d="M24 34V12"/>
      <path d="M30.5 34V24"/>
      <path d="M37 34V17"/>
    </g>
    <g fill="#e6dcff">
      <circle cx="11" cy="12.6" r="1.7"/>
      <circle cx="24" cy="7.6" r="1.9"/>
      <circle cx="37" cy="12.6" r="1.7"/>
    </g>
    <path d="M9 39.5c2.5-2.2 5-2.2 7.5 0s5 2.2 7.5 0 5-2.2 7.5 0 5 2.2 7.5 0" stroke="#b69cff" strokeWidth="1.8" strokeLinecap="round"/>
  </svg>
}
