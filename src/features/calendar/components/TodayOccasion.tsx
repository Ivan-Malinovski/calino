import type { JSX } from 'react'
import type { Landscape, Motif } from '../lib/todayArtwork'

import type { Composition } from '../lib/todayComposition'
import { TodayMusic } from './TodayMusic'
import { ChristmasFir } from './ChristmasFir'
import { RegionalBoat } from './TodayAsia'
import { Ferry, Railway, RoadTrip, Waypost } from './TodayTravel'

// The focal point sits inside the shared crop for phones and wide displays.
const gold = '#ffe7a0',
  cream = '#fff5dc',
  red = '#dc4d59',
  dark = '#343958'
const heart = 'M0 16C-34-4-10-24 0-11C10-24 34-4 0 16'
interface Props {
  motif: Exclude<Motif, 'travel'>
  plan: Composition
  season: Landscape['season']
  ink: string
  night: boolean
}
function decoration({ motif, season, ink, night, plan }: Props): JSX.Element {
  switch (motif) {
    case 'christmas':
      return <ChristmasFir night={night} snow={season === 'winter' && !plan.tropical} />
    case 'birthday':
    case 'hearts':
      return (
        <>
          <path d="M0 1v-12" stroke={dark} strokeWidth="3" />
          <path d="M-8-4l8-5 8 5-8-1z" fill={red} />
          {[
            [-19, -59, red],
            [17, -64, '#ec9d52'],
            [0, -83, '#fc7798'],
          ].map(([x, y, color], i) => (
            <g key={i} transform={`translate(${x} ${y})`}>
              {[dark, cream].map((stroke, layer) => (
                <path
                  key={stroke}
                  d={`M0 16 Q${i * 8 - 9} 29 ${-Number(x)} ${-Number(y) - 8}`}
                  stroke={stroke}
                  fill="none"
                  opacity={layer ? 1 : 0.55}
                  strokeWidth={layer ? 1.5 : 3}
                />
              ))}
              {motif === 'birthday' ? (
                <>
                  <ellipse rx="15" ry="19" fill={String(color)} />
                  <path d="M0 17l-3 6h6z" fill={String(color)} />
                </>
              ) : (
                <path d={heart} fill={String(color)} />
              )}
              <ellipse cx="-7" cy="-7" rx="3" ry="5" fill="white" opacity=".55" />
            </g>
          ))}
        </>
      )
    case 'anniversary':
      return (
        <g transform="translate(0 -24)">
          <g stroke="#a86839" strokeWidth="9" fill="none">
            <circle cx="-13" r="21" />
            <circle cx="13" r="21" />
          </g>
          <g stroke={gold} strokeWidth="6" fill="none">
            <circle cx="-13" r="21" />
            <circle cx="13" r="21" />
          </g>
          <path fill="#fffdfa" d="M-24-32l6-7h10l6 7-11 11z" />
          <path d={heart} transform="translate(9 -49) scale(.65)" fill={red} />
        </g>
      )
    case 'fireworks':
      return (
        <>
          {[
            [-28, -91, '#ff895f'],
            [17, -102, gold],
            [7, -70, '#fa7893'],
          ].map(([x, y, color], i) => (
            <g
              key={i}
              transform={`translate(${x} ${y}) scale(.66)`}
              stroke={String(color)}
              strokeWidth="3"
              strokeLinecap="round"
            >
              {Array.from({ length: 14 }, (_, j) => (
                <path
                  key={j}
                  d={j % 2 ? 'M0-8V-19' : 'M0-12V-23M0-29v1'}
                  transform={`rotate(${(j * 360) / 14})`}
                />
              ))}
            </g>
          ))}
        </>
      )
    case 'halloween':
      return (
        <g transform="translate(0 -24)">
          <path d="M0-20l-5-15" stroke={dark} strokeWidth="7" />
          {[-15, 15, 0].map((x) => (
            <ellipse key={x} cx={x} rx="20" ry="24" fill={x ? '#de6529' : '#ff922f'} />
          ))}
          <path
            d="M-24-3l11-11 6 13zm48 0L13-14 7-1zM-21 5l12 4 3-4 8 5 5-4 4 3 10-4Q0 32-21 5"
            fill={dark}
          />
        </g>
      )
    case 'easter':
      return (
        <>
          <path d="M-39 0Q-31-15 0-19Q33-16 39 0Z" fill="#699573" />
          {['#db7294', '#75b7c8', '#fbb855'].map((color, i) => (
            <g
              key={i}
              transform={`translate(${(i - 1) * 21} ${i === 1 ? -28 : -17}) rotate(${(i - 1) * 16})`}
            >
              <path d="M0 18C-26 18-14-23 0-23S26 18 0 18" fill={color} />
              <path d="M-14-2l7 6 7-6 7 6 7-6" fill="none" stroke={cream} strokeWidth="3" />
            </g>
          ))}
        </>
      )
    case 'lanterns':
    case 'lights':
      return (
        <>
          <path
            d="M180-198Q0 35-180-198"
            fill="none"
            stroke={dark}
            strokeWidth="1.5"
            opacity=".55"
          />
          {[-28, 0, 28].map((x) => (
            <g key={x} transform={`translate(${x} ${x === 0 ? -54 : -68})`}>
              <path d={x === 0 ? 'M0-28V-14' : 'M0-17V-14'} stroke={dark} strokeWidth="2" />
              <circle r="24" fill={gold} opacity=".2" />
              <rect
                x="-11"
                y="-14"
                width="22"
                height="28"
                rx="8"
                fill={motif === 'lanterns' ? red : '#ffa855'}
              />
              <path d="M-7-14H7M-7 14H7M0 14v10" stroke={gold} strokeWidth="3" />
              <ellipse rx="5" ry="10" fill={gold} />
            </g>
          ))}
        </>
      )
    case 'music':
      return <TodayMusic night={night} />
    case 'train':
      return <Railway ink={ink} night={night} region={plan.region} />
    case 'ferry':
      return plan.tropical ? <RegionalBoat ink={ink} night={night} /> : <Ferry night={night} />
    case 'road':
      return <RoadTrip season={plan.tropical ? 'summer' : season} ink={ink} night={night} />
    case 'journey':
      return <Waypost />
    case 'beach':
      return (
        <g transform="rotate(9) scale(.9)">
          <path d="M0 0v-69" stroke={dark} strokeWidth="4" />
          <path d="M-42-48Q0-99 42-48" fill={red} />
          <path d="M-16-48Q0-99 16-48" fill={cream} />
        </g>
      )
  }
}
// Everything that touches the ground shares a continuous foreground bank.
// Its flat clearing covers both sides of the tree, including the parcels.
const bank = 'M-125 48Q-99 18-74 13L-88 11Q-65 1-49-5Q-16-12 44-7L200-51V48Z'
const meadow = { winter: '#e1efff', spring: '#93c8a4', summer: '#80bb8a', autumn: '#dc975e' }
export function TodayOccasion(props: Props): JSX.Element {
  const { motif, season, ink, night, plan } = props
  const grounded = [
    'christmas',
    'music',
    'birthday',
    'hearts',
    'anniversary',
    'halloween',
    'easter',
    'beach',
    'journey',
  ].includes(motif)
  const sand = motif === 'beach'
  const x = grounded ? plan.shoreX : motif === 'ferry' ? plan.shipX : 630
  const y = grounded ? plan.shoreY : motif === 'ferry' ? plan.shipY : 146
  return (
    <g transform={`translate(${x} ${y})`}>
      {grounded && (
        <g>
          <path d={bank} fill={ink} data-occasion-bank="" />
          <path
            d="M-87 11Q-42-15 44-7L200-51V-16L45 8Q0 14-50 9Z"
            fill={sand ? gold : meadow[plan.tropical ? 'summer' : season]}
            opacity={night ? 0.45 : 0.94}
          />
          <path d="M-80 17h27m-48 7h39m-9 5h48" stroke={cream} strokeWidth="1.5" opacity=".55" />
          <ellipse
            cy="2"
            rx={motif === 'birthday' || motif === 'hearts' || sand ? 12 : 40}
            ry="4"
            fill={ink}
            opacity=".38"
          />
          {!sand && (
            <path
              d="M-46 6l-7-11 8 6 3-10 1 11 8-5-6 10ZM42 0l-6-9 9 5 2-12 3 12 7-4-7 11Z"
              fill={ink}
              opacity=".76"
            />
          )}
        </g>
      )}
      <g data-occasion={motif}>{decoration(props)}</g>
    </g>
  )
}
