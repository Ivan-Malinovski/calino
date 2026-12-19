import { useId, type JSX } from 'react'

// The body rests on the same clearing as the amplifier. Keep the instrument
// outline legible even when the headstock is only a few pixels across.
const body =
  'M0-44C-10-44-15-39-12-31C-9-24-19-23-19-13C-19-4-12 1 0 1S19-4 19-13C19-23 9-24 12-31C15-39 10-44 0-44Z'

export function TodayMusic({ night }: { night: boolean }): JSX.Element {
  const id = useId()
  const edge = night ? '#ffcd83' : '#ffe6ad'
  const dark = '#332436'
  return (
    <g data-instrument="guitar">
      <defs>
        <radialGradient id={`${id}maple`} cx="39%" cy="43%" r="60%">
          <stop stopColor={night ? '#ffd27d' : '#ffe394'} />
          <stop offset=".62" stopColor={night ? '#cf7038' : '#f2a549'} />
          <stop offset="1" stopColor={night ? '#913436' : '#c3522f'} />
        </radialGradient>
        <pattern id={`${id}grille`} width="3" height="3" patternUnits="userSpaceOnUse">
          <rect width="3" height="3" fill="#503944" />
          <path d="M0 0L3 3M3 0L0 3" stroke="#d7ac84" strokeWidth=".65" />
        </pattern>
      </defs>
      {/* Leather handle, brass controls and woven speaker cloth. */}
      <g transform="translate(1 0)">
        <path d="M10-31Q10-36 13-36H22Q25-36 25-31" stroke={dark} strokeWidth="2.6" fill="none" />
        <rect x="3" y="-6" width="30" height="8" rx="1" fill={dark} />
        <rect y="-33" width="38" height="33" rx="3" fill={dark} />
        <rect
          y="-33"
          width="34"
          height="33"
          rx="3"
          fill={night ? '#28545d' : '#226d72'}
          stroke="#183944"
        />
        <rect x="3" y="-30" width="28" height="5" rx="1" fill="#212737" />
        <path d="M7-27.5h.1m5 0h.1m5 0h.1" stroke={edge} strokeLinecap="round" strokeWidth="2.5" />
        <circle cx="27" cy="-27.5" r="1.5" fill="#ff8759" />
        <rect
          x="3"
          y="-22"
          width="28"
          height="19"
          rx="1.5"
          fill={`url(#${id}grille)`}
          stroke={edge}
          strokeWidth="1.2"
        />
        <path d="M13-19H21" stroke={edge} strokeWidth="1.6" strokeLinecap="round" />
      </g>
      <g transform="translate(-19 1) rotate(15)">
        <path d={body} fill="#792f32" transform="translate(2 0)" stroke={dark} strokeWidth="1.5" />
        <path d={body} fill={`url(#${id}maple)`} stroke={edge} strokeWidth="1.4" />
        <path d="M7-29Q13-18 6-16Q2-16 5-20Q9-23 7-29" fill="#812f2a" />
        <circle cy="-26" r="6.5" fill="none" stroke="#9f442b" />
        <circle cy="-26" r="5" fill={dark} />
        <path d="M-7-13H7L6-10H-6Z" fill={dark} />
        <path d="M-3.5-33L-2.5-78H2.5L3.5-33Z" fill={dark} stroke="#a75534" strokeWidth=".9" />
        <path
          d="M-2.8-71h5.6m-5.6 6h5.6m-5.6 6h5.6m-5.6 5h5.6m-5.6 5h5.6m-5.6 4h5.6m-5.6 4h5.6"
          stroke="#c69666"
          strokeWidth=".8"
        />
        <path d="M-2.5-76L-5-88Q0-91 5-88L2.5-76Z" fill="#99432e" stroke={dark} strokeWidth="1.3" />
        <path d="M-5-86h10m-9.5 4h9m-8 4h7" stroke={edge} strokeLinecap="round" strokeWidth="1.8" />
        <path d="M-1.6-12L-1-77M1.6-12L1-77" stroke="#fff1c8" strokeWidth=".65" />
      </g>
      {/* A short phrase above the amp, against the distant hills. */}
      <g
        fill={night ? '#ffdf95' : '#333451'}
        stroke={night ? '#302441' : '#fff4d8'}
        strokeWidth="1.5"
        paintOrder="stroke"
      >
        <path
          transform="translate(14 -54) rotate(-8)"
          d="M0 0v-15l14-2V-3c0 5-8 5-8 1q0-4 6-3v-8L2-12V0c0 5-8 5-8 1q0-4 6-3Z"
        />
        <path
          transform="translate(34 -80) rotate(12) scale(.8)"
          d="M0 0v-17q2 4 6 5q4 2 1 7q0-4-5-5V0c0 5-8 5-8 1q0-4 6-3Z"
        />
      </g>
    </g>
  )
}
