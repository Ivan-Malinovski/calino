import { useId, type JSX } from 'react'

// Draw the lowest boughs first. Their tips hang below the lights, leaving
// the centre of the fir dark enough for the fine details at phone scale.
const boughs = [
  'M-2-53Q-12-34-31-25L-25-24Q-30-18-39-15L-29-14L-32-10Q-23-10-17-13L-20-8Q-12-8-7-11L-8-7Q0-6 7-11L6-8Q15-9 20-13L19-10Q27-10 33-13L29-16L38-15Q30-19 25-26L30-25Q13-35-2-53Z',
  'M1-65Q-10-48-25-40L-21-40Q-25-34-32-30L-23-31L-26-26Q-16-26-11-30L-13-25Q-5-26 0-30L-1-24Q7-26 12-30L11-26Q20-27 24-31L22-28L32-29Q23-34 20-41L25-39Q11-50 1-65Z',
  'M-1-76Q-8-63-19-56L-15-56Q-19-50-25-47L-18-48L-20-44Q-13-44-8-48L-10-43Q-3-43 2-48L1-41Q7-42 12-47L11-44Q19-44 24-46Q18-50 15-56L20-54Q6-65-1-76Z',
  'M0-86Q-4-76-11-71L-8-71Q-12-65-17-63L-11-64L-13-60Q-7-61-4-64L-4-60Q1-61 4-65L4-61L11-64L10-62L17-62Q10-68 9-72L12-71Q5-78 0-86Z',
]
const lights = [
  [-8, -70],
  [0, -68],
  [9, -70],
  [-15, -54],
  [-8, -52],
  [0, -52],
  [9, -54],
  [15, -57],
  [-21, -41],
  [-13, -38],
  [-4, -36],
  [6, -36],
  [15, -37],
  [22, -40],
  [-29, -22],
  [-20, -20],
  [-11, -19],
  [-2, -20],
  [8, -21],
  [18, -24],
  [26, -26],
]
const baubles = [
  [-4, -64],
  [6, -59],
  [-12, -48],
  [4, -45],
  [15, -50],
  [-18, -33],
  [-6, -30],
  [11, -32],
  [22, -28],
  [-25, -18],
  [-13, -24],
  [2, -14],
  [17, -16],
]

function Parcel({
  x,
  y,
  width,
  color,
  shade,
  ribbon,
}: {
  x: number
  y: number
  width: number
  color: string
  shade: string
  ribbon: string
}) {
  const half = width / 2
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x={-half} width={width} height={3 - y} rx="1" fill={color} />
      <path d={`M${half - 5} 0h5v${3 - y}h-5zM${-half} 2h${width}v2h-${width}z`} fill={shade} />
      <rect x={-half - 1} width={width + 2} height="3" rx=".8" fill={color} />
      <path d={`M-3 0v${3 - y}`} stroke={ribbon} strokeWidth="3" />
      <path
        d="M-3 0Q-10-1-8-4Q-6-6-3 0Q1-7 3-4Q5-1-3 0Z"
        fill="none"
        stroke={ribbon}
        strokeWidth="1.5"
      />
    </g>
  )
}

export function ChristmasFir({ night, snow }: { night: boolean; snow: boolean }): JSX.Element {
  const glow = useId()
  const pine = night
    ? ['#0d293a', '#103748', '#154552', '#225a5a']
    : ['#103f43', '#115148', '#166457', '#207465']
  const sunlit = night ? '#367675' : '#43947a'
  return (
    <g data-fir={snow ? 'winter' : 'evergreen'}>
      <defs>
        <radialGradient id={glow}>
          <stop stopColor="#fff5a2" stopOpacity=".95" />
          <stop offset=".36" stopColor="#ffc459" stopOpacity=".58" />
          <stop offset="1" stopColor="#ffad36" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d="M-4-22H4V2H-4Z" fill="#503a40" />
      <path d="M-4-14H-1V2H-4Z" fill="#936047" />
      {boughs.map((d, i) => (
        <path key={i} d={d} fill={pine[i]} />
      ))}
      <path
        fill={sunlit}
        d="M0-84Q-4-75-11-71L-8-71-15-64Q-6-68 0-78ZM-6-64Q-14-53-24-47L-17-49-20-45Q-11-49-6-57L-7-54Q-2-58 0-63L-6-60ZM-13-46Q-21-35-31-30L-23-32-25-27Q-17-30-10-40L-11-36Q-5-40-4-44ZM-19-28Q-27-19-38-15Q-22-15-15-23L-18-18Q-10-21-6-27L-16-24Z"
      />
      <path
        fill="#082634"
        opacity=".4"
        d="M5-75L16-63L9-65ZM9-61Q16-51 23-47L12-50L13-48L6-54ZM8-44Q18-38 30-30L20-32L22-29Q12-33 8-44ZM8-29L17-27Q23-19 36-15L24-16L27-12Q13-15 8-29Z"
      />
      {snow && (
        <g fill={night ? '#a6c8ec' : '#edf8ff'}>
          <path d="M0-85Q-3-78-10-72Q-6-72-3-75Q-1-72 1-76Q4-74 7-75L2-82Z" />
          <path d="M-9-63Q-14-56-20-55Q-17-52-12-56Q-7-55-5-61ZM9-64Q11-58 19-55Q17-53 12-55Q8-54 6-59Z" />
          <path d="M-14-46Q-19-41-26-39Q-24-36-17-39Q-12-38-9-44ZM-3-46Q-5-42-10-40Q-5-38-2-41Q2-39 5-44Q0-42-3-46ZM15-47Q18-42 25-40Q21-37 16-40Q12-39 10-44Z" />
          <path d="M-20-29Q-25-24-32-24Q-29-20-23-23Q-18-21-13-27ZM-3-28Q-5-25-11-23Q-8-21-3-23Q2-21 6-26L1-25ZM23-28Q27-21 33-20Q28-18 25-21Q21-19 18-25Z" />
        </g>
      )}
      <path
        d="M-9-71Q0-65 10-70M-16-54Q0-48 16-57M-22-41Q0-32 23-40M-30-22Q-9-15 27-26"
        stroke="#e9b65a"
        strokeWidth=".85"
        fill="none"
      />
      {baubles.map(([x, y], i) => (
        <g key={i} transform={`translate(${x} ${y})`}>
          <circle r="2.65" fill={i % 4 === 1 ? '#e7a342' : '#b42d42'} />
          <circle r="2.15" cx="-.35" cy="-.4" fill={i % 4 === 1 ? '#ffd976' : '#f35950'} />
          <circle r=".7" cx="-1" cy="-1" fill="#fff1cd" />
        </g>
      ))}
      {lights.map(([x, y], i) => (
        <g key={i} transform={`translate(${x} ${y})`}>
          <circle r={night ? 5 : 3} fill={`url(#${glow})`} opacity={night ? 0.94 : 0.52} />
          <circle r="1.35" fill="#fff3ac" />
        </g>
      ))}
      <g transform="translate(0 -89)">
        <circle r="15" fill={`url(#${glow})`} opacity={night ? 0.84 : 0.42} />
        <path d="M0-9L2-3L9-3L4 1L5 8L0 4L-5 8L-4 1L-9-3L-2-3Z" fill="#e9a43e" />
        <path
          d="M0 0V-9L2-3ZM0 0L9-3L4 1ZM0 0L5 8L0 4ZM0 0L-5 8L-4 1ZM0 0L-9-3H-2Z"
          fill="#fff5b4"
        />
      </g>
      <Parcel x={-23} y={-9} width={17} color="#ba354d" shade="#852c43" ribbon="#ffc869" />
      <Parcel x={23} y={-13} width={20} color="#e04847" shade="#a02b43" ribbon="#ffd976" />
      <Parcel x={11} y={-6} width={12} color="#ebb058" shade="#c27843" ribbon="#fff0c3" />
    </g>
  )
}
