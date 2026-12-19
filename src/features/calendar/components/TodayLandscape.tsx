import { useId, type JSX } from 'react'

import { landscape, type Motif } from '../lib/todayArtwork'
import { composition, ridgePath } from '../lib/todayComposition'
import { Flight, Terminal } from './TodayTravel'
import { AsianHorizon } from './TodayAsia'
import { TodayOccasion } from './TodayOccasion'
import { TodayScenery } from './TodayScenery'

// Sky, horizon, lake and successive ridgelines, far to near.
const palettes = {
  dawn: [
    '#bfbcfa',
    '#ffd2a6',
    '#ecbcce',
    '#ffe8cb',
    '#93aece',
    '#c2b6db',
    '#a895bd',
    '#797ab1',
    '#595f96',
    '#403f72',
  ],
  day: [
    '#92c4fa',
    '#f6e8d6',
    '#e4cbe0',
    '#f7ddcb',
    '#98b8e4',
    '#b5bde3',
    '#899ed1',
    '#647eb7',
    '#47679c',
    '#2e4d83',
  ],
  dusk: [
    '#9b85cd',
    '#ffad8b',
    '#ffc77b',
    '#ffd899',
    '#bf87ac',
    '#d88e9e',
    '#b87392',
    '#895789',
    '#684774',
    '#392d59',
  ],
  night: [
    '#102044',
    '#414c83',
    '#8283b2',
    '#777fac',
    '#193264',
    '#484f80',
    '#373f72',
    '#263762',
    '#1d2953',
    '#101937',
  ],
}

export function TodayLandscape({
  phase,
  day,
  motif,
  alternate,
  southern,
  moon,
}: {
  phase: keyof typeof palettes
  day: string
  motif?: Motif
  alternate: number
  southern: boolean
  moon?: number
}): JSX.Element {
  const scene = landscape(day, alternate, southern)
  const { season, place, variation } = scene
  const tint =
    scene.region === 'thailand'
      ? '#62d8bd'
      : { winter: '#ceeaff', spring: '#ffc0d5', summer: '#75cbaa', autumn: '#f8a25c' }[season]
  const colors = palettes[phase]
  const id = useId()
  const night = phase === 'night'
  const falls = place === 'falls' && !!motif
  const aurora = night && (place === 'fjord' || place === 'forest')
  const plan = composition(scene, phase, motif)
  const { lightX, lightY, lightRadius } = plan
  const petals = season === 'spring' && (scene.region === 'japan' || place === 'orchard')
  const snow = season === 'winter' && !plan.tropical && place !== 'dunes'
  const light = night && moon !== undefined ? (1 - Math.cos(2 * Math.PI * moon)) / 2 : 1
  const flight = motif === 'travel'
  const celestial = night ? '#fff7da' : '#fff9dc'
  const haze = { dawn: '#e695a3', day: '#afcfff', dusk: '#ed9059', night: '#22366c' }[phase]
  return (
    <svg
      data-region={scene.region}
      data-place={place}
      data-season={season}
      viewBox="0 0 810 180"
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${id}sky`} x2="0" y2="1">
          <stop stopColor={colors[0]} />
          <stop
            offset=".65"
            stopColor={plan.tropical && phase === 'dusk' ? '#ff855f' : colors[1]}
          />
          <stop offset="1" stopColor={colors[2]} />
        </linearGradient>
        <radialGradient id={`${id}glow`}>
          <stop stopColor={celestial} stopOpacity={night ? 0.32 : 0.5} />
          <stop offset="1" stopColor={celestial} stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={`${id}lake`}
          gradientUnits="userSpaceOnUse"
          x1="0"
          x2="0"
          y1="121"
          y2="180"
        >
          <stop stopColor={plan.tropical && phase === 'day' ? '#9ae2da' : colors[3]} />
          <stop offset="1" stopColor={plan.tropical && !night ? '#308e95' : colors[4]} />
        </linearGradient>
        {aurora && (
          <linearGradient id={`${id}aurora`} x2="0" y2="1">
            <stop stopColor="#8b7bff" stopOpacity="0" />
            <stop offset=".68" stopColor="#64e5ed" stopOpacity=".3" />
            <stop offset="1" stopColor="#99ffcb" stopOpacity=".86" />
          </linearGradient>
        )}
        <path
          id={`${id}tree`}
          d="M0 0l-4 12 2-1-5 10 3-1-6 10 5-1-7 11h10v5h4v-5h10L5 29l5 1-6-10 3 1-5-10 2 1z"
        />
      </defs>
      <path fill={`url(#${id}sky)`} d="M0 0h810v180H0z" />
      <rect
        width="810"
        height="180"
        fill={tint}
        opacity={night ? 0.06 : 0.12 + variation(56) * 0.18}
      />
      {aurora && (
        <g data-motion="aurora" fill={`url(#${id}aurora)`} opacity={motif ? 0.45 : 0.9}>
          <path d="M305-12H810V4Q747 9 684 53T557 48Q534 27 492 60T305 9Z" />
          <path d="M392-12H810V32Q758 15 697 55T601 62Q534 16 488 59T392 31Z" opacity=".55" />
        </g>
      )}
      {night && (
        <path
          data-motion="stars"
          stroke="#fff"
          strokeWidth="2"
          strokeLinecap="round"
          d="M370 29h.1m69 3h.1m61-15h.1m9 31h.1m110-32h.1m63 34h.1m56-32h.1m37 22h.1M398 55h.1"
        />
      )}
      {night && (
        <path
          data-motion="meteor"
          d="M568 18l32 11"
          stroke="#fffcf0"
          opacity="0"
          strokeLinecap="round"
        />
      )}
      <g transform={`translate(${lightX} ${lightY})`}>
        <circle opacity={0.1 + light * 0.9} r={lightRadius * 2.7} fill={`url(#${id}glow)`} />
        {night && moon !== undefined ? (
          <g data-lunar-phase={moon} transform={`scale(${moon < 0.5 !== southern ? 1 : -1} 1)`}>
            <circle r={lightRadius} fill="#243363" opacity=".55" />
            {light > 0.001 && (
              <path
                fill={celestial}
                d={`M0 ${-lightRadius} A${lightRadius} ${lightRadius} 0 0 1 0 ${lightRadius} A${Math.abs(2 * light - 1) * lightRadius} ${lightRadius} 0 0 ${light > 0.5 ? 1 : 0} 0 ${-lightRadius}Z`}
              />
            )}
          </g>
        ) : night ? (
          <path
            fill={celestial}
            transform={`scale(${lightRadius / 26})`}
            d="M3-26a26 26 0 1 0 23 37 26 26 0 0 1-23-37"
          />
        ) : (
          <circle r={lightRadius} fill={celestial} />
        )}
      </g>
      <path
        data-motion="clouds"
        fill="#fff6e6"
        opacity={night ? 0.15 : 0.5}
        d={
          plan.openSky
            ? 'M274 47l95-4 40 4-77 1zM700 26l51-3 41 3z'
            : 'M274 47l95-4 40 4-77 1zM596 26l83-3 41 3zM445 68l90-2 38 3z'
        }
      />
      {flight && (
        <g data-motion="air">
          <Flight plan={plan} phase={phase} id={id} />
        </g>
      )}
      {scene.region !== 'original' ? (
        <AsianHorizon
          {...scene}
          phase={phase}
          plan={plan}
          ink={colors[9]}
          fill={colors[7]}
          motif={motif}
        />
      ) : (
        <>
          <path fill={colors[5]} d={ridgePath} />
          <path
            fill={colors[6]}
            d="M0 89L247 101 320 79 395 100 447 80 500 103 571 118 640 95 716 66 753 82 810 57V180H0z"
          />
          <path fill={colors[7]} d="M0 91Q205 59 338 95T531 125Q635 115 704 95T810 82V180H0z" />
          <path
            d="M0 89L247 101 320 79 395 100 447 80 500 103 571 118 640 95 716 66 753 82 810 57V180H0z"
            fill={tint}
            opacity={night ? 0.12 : 0.38}
          />
          {season === 'winter' && (
            <path
              fill={night ? '#969cc7' : '#eff8ff'}
              d="M310 69L348 49L388 71L357 61L347 65L336 60ZM667 70L730 38L790 66L742 53L732 57L723 49Z"
            />
          )}
        </>
      )}
      <path fill={`url(#${id}lake)`} d="M0 121H810V180H0z" />
      <g
        transform={`translate(${lightX} 0)`}
        opacity={0.15 + light * 0.85}
        stroke={celestial}
        strokeLinecap="round"
      >
        {Array.from({ length: 10 }, (_, i) => {
          const x = (variation(110 + i) - 0.5) * (12 + i * 3)
          const half = lightRadius * (0.24 + 0.55 * variation(130 + i))
          return (
            <path
              data-motion={i % 2 ? 'wave' : 'ripple'}
              key={i}
              d={`M${x - half} ${124 + i * 4.6}h${2 * half}`}
              opacity={(night ? 0.6 : 0.88) * (1 - i * 0.07)}
              strokeWidth={2 - i * 0.09}
            />
          )
        })}
      </g>
      {scene.region === 'original' && (
        <path
          fill={colors[8]}
          d="M0 89Q236 72 345 110T484 135L339 139 440 151 0 180zM810 77Q751 102 700 115L635 136 810 139z"
        />
      )}
      <TodayScenery
        {...scene}
        plan={plan}
        phase={phase}
        motif={motif}
        hasOccasion={!!motif}
        night={night}
        tree={`${id}tree`}
        ink={colors[9]}
        fill={colors[8]}
        lake={`url(#${id}lake)`}
      >
        {flight && place === 'skyline' && <Terminal ink={colors[9]} night={night} />}
        {motif && motif !== 'travel' && (
          <TodayOccasion plan={plan} motif={motif} night={night} ink={colors[9]} season={season} />
        )}
      </TodayScenery>
      {motif && (
        <rect
          width="810"
          height="180"
          fill={haze}
          opacity={night ? 0.17 : phase === 'day' ? 0.035 : 0.09}
        />
      )}
      {!night && !plan.openSky && !plan.monsoon && (
        <path
          transform={falls ? 'translate(-60 0)' : undefined}
          stroke="#425782"
          strokeLinecap="round"
          strokeWidth="1.7"
          fill="none"
          d="M460 40q6 0 9 5 1-5 8-7m-46 17q5-1 8 3 1-4 6-5m44-20q4-1 6 3 1-3 5-4"
        />
      )}
      {(petals || snow) && (
        <g fill={petals ? '#ffd3e3' : '#fff'}>
          {Array.from({ length: petals ? 10 : 17 }, (_, i) => (
            <ellipse
              key={i}
              data-motion={petals ? 'petal' : 'snow'}
              cx={315 + variation(i + 543) * 495}
              cy="-6"
              rx={petals ? 2.7 : 0.8 + variation(i + 400)}
              ry={petals ? 1.5 : 1.2}
              style={{
                animationDelay: `${-variation(i + 200) * 18}s`,
                animationDuration: `${10 + variation(i + 300) * 8}s`,
              }}
            />
          ))}
        </g>
      )}
    </svg>
  )
}
