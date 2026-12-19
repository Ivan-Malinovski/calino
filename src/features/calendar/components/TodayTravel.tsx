import type { JSX } from 'react'
import type { Landscape, Region } from '../lib/todayArtwork'
import type { Composition, Phase } from '../lib/todayComposition'

// Local origin is the same shoreline point as the celebrations (630, 146).
// Keep the vehicles and their supporting terrain in one coordinate system.
const ivory = '#fff5db'
const coral = '#e75b4b'
const navy = '#24385c'
const brass = '#ffc66b'

export function Railway({
  ink,
  night,
  region,
}: {
  ink: string
  night: boolean
  region: Region
}): JSX.Element {
  const express = region === 'japan' || region === 'china'
  const stripe = region === 'japan' ? '#2066ba' : region === 'china' ? '#bb343f' : coral
  const body = night ? '#51618a' : ivory
  const stone = night ? '#7280a4' : '#d6a17d'
  return (
    <>
      {/* Abutments, five open masonry arches and a parapet. */}
      <path
        d="M-630 12Q-352-42-215-44L-180-40-143-21-112 13H-630ZM70 14L121-41 180-58V34H62Z"
        fill={ink}
      />
      <g fill={ink}>
        {[-150, -100, -50, 0, 50].map((x) => (
          <g key={x} transform={`translate(${x} 0)`}>
            <path d="M-1 13V-35H50V13H42V-4A18 18 0 0 0 6-4V13Z" />
            <path d="M-1 11V-34H50V11H46V-5A20 20 0 0 0 6-5V11Z" fill={stone} />
            <path d="M-5 14V9H9V14ZM-4-7H8V-4H-4Z" />
            <path
              d="M-3-21H5M-2-15H7M-2 2H5M20-30H31"
              stroke={ivory}
              opacity=".45"
              strokeWidth="2"
            />
            <path d="M-7 17H9M-2 21H6" stroke={stone} strokeWidth="2" opacity=".55" />
          </g>
        ))}
        <path d="M-195-40H130V-33H-195Z" />
        <path d="M-185-35H128" stroke={stone} strokeWidth="2" />
      </g>
      <g data-motion="rail">
        {express ? (
          <g transform="translate(0 -40)" data-express={region}>
            <path d="M-192 0V-18H-11Q0-18 17-11L40-5Q48 0 37 0Z" fill={body} />
            <path d="M-192-5H11L36-2H-192Z" fill={stripe} />
            <path
              d="M-184-11H-17"
              stroke={night ? brass : navy}
              strokeWidth="6"
              strokeDasharray={region === 'japan' ? '5 4' : '10 2'}
            />
            <path d="M-10-16H-4Q3-16 13-11L-6-10Z" fill={navy} />
            <path d="M-71-17V-1M-136-17V-1" stroke={navy} strokeWidth="2" />
            <circle cx="29" cy="-4" r="1.7" fill={brass} />
          </g>
        ) : (
          <g transform="translate(-10 -40)">
            {[-174, -116, -58].map((x) => (
              <g key={x} transform={`translate(${x} 0)`}>
                <rect x="-1" y="-15" width="59" height="15" rx="3" fill={navy} />
                <path d="M0-3V-17Q0-21 5-21H49Q54-21 54-17V-3Z" fill={body} />
                <path d="M0-8H54V-3H0Z" fill={coral} />
                <path
                  d="M4-14H51"
                  stroke={night ? brass : navy}
                  strokeWidth="6"
                  strokeDasharray="7 3"
                />
              </g>
            ))}
            <path d="M0 0V-21H25Q36-21 49-6Q54 0 45 0Z" fill={navy} />
            <path d="M-1-3V-21H24Q30-21 34-17L47-6H23L14-3Z" fill={body} />
            <path d="M0-3V-8H21L28-11H42L48-5H28L20-3Z" fill={coral} />
            <path d="M5-17H16V-11H5ZM25-18H33L41-12H29Z" fill={night ? brass : navy} />
            <circle cx="45" cy="-7" r="2" fill={ivory} />
          </g>
        )}
      </g>
    </>
  )
}

export function Ferry({ night }: { night: boolean }): JSX.Element {
  const windows = night ? brass : navy
  return (
    <g transform="translate(-5 4)">
      <path d="M-140 2L-30-4 44 2-36 5Z" fill={ivory} opacity=".55" />
      <path
        d="M-112 6h35m-6 4h39m-9-4h52m18 1h35"
        stroke={ivory}
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path d="M-45-14V-27H-34V-36H15L27-24H37V-14Z" fill={night ? '#51618a' : ivory} />
      <path d="M-22-35L-26-49H-12L-7-35Z" fill={coral} />
      <path d="M-26-46L-27-50H-13L-12-46Z" fill={navy} />
      <path d="M9-36V-55M4-45H14" stroke={navy} strokeWidth="2" />
      <path d="M8-55L-6-52 8-49Z" fill={coral} />
      <path d="M-34-31H18M-41-22H32" stroke={windows} strokeWidth="4" strokeDasharray="5 3" />
      <path d="M-51-17H31L53-21Q47-7 34 0H-39Z" fill={navy} />
      <path d="M-47-11H29L50-15 47-11 30-7H-44Z" fill={coral} />
      <path d="M-42-14H25" stroke={ivory} strokeDasharray="2 5" strokeWidth="2" />
      <path d="M-50 0Q-36-5-26 0H30Q40-6 51 0" fill={ivory} />
      <path d="M-27 9H27M-16 14H8" stroke={navy} opacity=".36" strokeWidth="2" />
    </g>
  )
}

const verge = { winter: '#d6e5f5', spring: '#90c796', summer: '#70b596', autumn: '#d98d58' }
export function RoadTrip({
  season,
  ink,
  night,
}: {
  season: Landscape['season']
  ink: string
  night: boolean
}): JSX.Element {
  return (
    <>
      <path d="M-310 34Q-204-8-92-4T180-48V34Z" fill={ink} />
      <path
        d="M-286 34Q-178-5-86-3T180-44V34Z"
        fill={verge[season]}
        opacity={night ? 0.36 : 0.85}
      />
      <path
        d="M-212 34Q-162 9-27 5T124-26L180-28Q144 10-9 19T-115 34Z"
        fill={navy}
        stroke={ivory}
        strokeWidth="2"
      />
      <path
        d="M-166 34Q-131 17-22 12T153-28"
        fill="none"
        stroke={brass}
        strokeWidth="2"
        strokeDasharray="12 9"
      />
      <g transform="translate(0 5) rotate(-5)">
        <path d="M-42-4V-21L-34-37H8Q15-37 27-22L40-19Q44-18 44-4Z" fill={coral} />
        <path d="M-37-22L-31-34H6Q12-34 22-22Z" fill={navy} />
        <path d="M-17-35V-22M2-35V-22" stroke={ivory} strokeWidth="3" />
        <path d="M-44-8H46M-34-38H12" stroke={navy} strokeWidth="4" />
        <rect x="-29" y="-51" width="36" height="11" rx="3" fill={brass} />
        <path d="M-22-51V-40M0-51V-40" stroke={navy} strokeWidth="3" />
        <path d="M37-16H44V-11H37Z" fill={ivory} />
        {[-25, 27].map((x) => (
          <g key={x} transform={`translate(${x} -5)`}>
            <circle r="8" fill={navy} />
            <circle r="4" fill={ivory} />
          </g>
        ))}
      </g>
    </>
  )
}

// The airport belongs to the city shoreline, not to the airplane. A flight
// over a forest or an observatory has no reason to introduce a second town.
export function Terminal({ ink, night }: { ink: string; night: boolean }): JSX.Element {
  return (
    <g transform="translate(674 128) scale(.74)" fill={ink} data-terminal="">
      <path d="M-113 1Q-94-6-40-6H57L106 10Z" />
      <path d="M-75-3H-56V-12H-17V-19H22V-11H52V0H-75Z" />
      <path d="M-11-18V-31L-15-40H7L3-31V-18Z" />
      <path d="M-4-40V-48" stroke={ink} strokeWidth="2" />
      <circle cx="-4" cy="-48" r="1.7" fill={coral} />
      <path
        d="M-12-36H4M-51-8H30M-70-2H38"
        stroke={night ? brass : ivory}
        strokeWidth="2"
        strokeDasharray="4 3"
      />
      {night && (
        <path d="M-55 6h32m-24 4h16m-12 5h9" stroke={brass} opacity=".55" strokeWidth="2" />
      )}
    </g>
  )
}

export function Flight({
  plan,
  phase,
  id,
}: {
  plan: Composition
  phase: Phase
  id: string
}): JSX.Element {
  const { planeX, planeY, scale, trail } = plan
  const night = phase === 'night'
  const hull = { night: '#9aaed1', day: '#fff9e8', dusk: '#ffd5ab', dawn: '#f7e2e8' }[phase]
  const shade = { night: '#495e8a', day: '#9daed0', dusk: '#a86a82', dawn: '#9b91bd' }[phase]
  const edge = night ? '#d2e5ff' : ivory
  return (
    <g data-occasion="travel" transform={`translate(${planeX} ${planeY}) rotate(-12)`}>
      <defs>
        <linearGradient id={`${id}trail`}>
          <stop stopColor={edge} stopOpacity="0" />
          <stop offset="1" stopColor={edge} stopOpacity={night ? 0.36 : 0.73} />
        </linearGradient>
        <linearGradient id={`${id}hull`} x2="0" y2="1">
          <stop stopColor={edge} />
          <stop offset=".48" stopColor={hull} />
          <stop offset="1" stopColor={shade} />
        </linearGradient>
      </defs>
      <path d={`M${-22 * scale - trail} 0l${trail} 2v1l${-trail} 2Z`} fill={`url(#${id}trail)`} />
      <g transform={`scale(${scale})`}>
        <path d="M-3-4L-24-20H-15L14-4Z" fill={shade} />
        <path
          d="M-39 1L-48-17H-40L-24-5H29Q37-5 41 0Q52 4 43 7Q33 10-15 7Z"
          fill={`url(#${id}hull)`}
        />
        <path d="M-39 0L-48-17H-40L-24-5Z" fill={night ? '#626da1' : '#c76155'} />
        <path d="M-23-4H29Q35-4 38-1" fill="none" stroke={edge} strokeWidth="1.6" />
        <path
          d="M-17 1H24"
          stroke={night ? brass : navy}
          strokeWidth="2.3"
          strokeDasharray="2.5 3"
        />
        <path d="M31-2H37L41 1H32Z" fill={navy} />
        <path d="M-4 4L-27 21H-16L16 4" fill={shade} />
        <path d="M-25 20L-5 4H12L-17 19Z" fill={hull} />
        <path d="M-9 12h10q4 0 4 4H-9z" fill={shade} />
        <circle cx="-25" cy="20" r="1.9" fill="#ff836a" />
        {night && (
          <>
            <circle cx="-25" cy="20" r="5" fill="#ff836a" opacity=".2" />
            <circle cx="43" cy="4" r="1.8" fill={ivory} />
          </>
        )}
      </g>
    </g>
  )
}

export function Waypost(): JSX.Element {
  return (
    <>
      <path d="M-13 2V-93H-5V2Z" fill="#774956" />
      <path d="M-9-90V-1" stroke={brass} strokeWidth="2" />
      <path d="M-32-86H20L31-77 20-68H-32Z" fill={coral} />
      <path d="M-33-64H16V-46H-33L-43-55Z" fill={navy} />
      <path
        d="M-23-77H18M11-82L18-77 11-72M8-55H-30M-23-60L-30-55-23-50"
        fill="none"
        stroke={ivory}
        strokeWidth="2.5"
      />
      <path d="M8-27V-35H23V-27" stroke={navy} strokeWidth="4" fill="none" />
      <rect
        x="-7"
        y="-28"
        width="46"
        height="30"
        rx="5"
        fill={brass}
        stroke={navy}
        strokeWidth="2"
      />
      <path d="M2-27V1M30-27V1" stroke="#9c5e46" strokeWidth="4" />
      <circle cx="20" cy="-18" r="6" fill="#448b99" />
      <path d="M9-13l9 3-2 7-9-3Z" fill={coral} />
    </>
  )
}
