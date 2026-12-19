import type { JSX, ReactNode } from 'react'
import type { Composition, Phase } from '../lib/todayComposition'
import type { Landscape, Motif } from '../lib/todayArtwork'
import { AsianShore } from './TodayAsia'
import { TodayNature } from './TodayNature'

interface Props extends Landscape {
  plan: Composition
  phase: Phase
  children: ReactNode
  motif?: Motif
  lake: string
  hasOccasion: boolean
  night: boolean
  tree: string
  ink: string
  fill: string
}
const foliage = { winter: '#d6edfa', spring: '#ffb7cd', summer: '#5eba95', autumn: '#ec8b48' }
const cream = '#fff5dd',
  amber = '#ffdb86'
// Each landmark includes its own shoreline so it can also be drawn in the
// distance on celebration days. Coordinates below are in the 810 × 180 scene.
function Observatory({ ink, fill, tree, night, season, plan }: Props): JSX.Element {
  const light = night ? amber : '#ffcc80'
  const copper = night ? '#397080' : '#54979d'
  const stone = night ? '#8791af' : '#eadac7'
  return (
    <g>
      {/* A rocky promontory, with a footpath curling down to the shore. */}
      <path d="M538 149l35-10 19-17 35-12 40-3 31 10 54 21 24 11Z" fill={fill} />
      <path d="M553 146l32-9 13-13 38-8 39 2 38 14 26 15Z" fill={ink} />
      <path d="M638 117q-47 10-24 13t-36 13q68-11 45-15t20-11" fill={stone} opacity=".7" />
      <path d="M531 153h66m-36 5h25m12-5h35" stroke={fill} strokeWidth="2" opacity=".6" />
      {/* The copper dome has a recessed shutter rather than an exposed barrel. */}
      <g transform="translate(642 117)">
        <path d="M9 0v-22h40V0Z" fill={stone} />
        <path d="M7-21l9-10h26l11 10Z" fill={season === 'winter' ? cream : ink} />
        <path d="M28-17h5v9h-5zm10 0h5v9h-5z" data-motion="window" fill={light} />
        <path d="M-23-30H23V0Q0 5-23 0Z" fill={stone} />
        <path d="M4-30h19V0L4 2Z" fill={ink} opacity=".34" />
        <path d="M-23-28h46v4h-46Z" fill={ink} opacity=".35" />
        <path d="M-7 1v-12a5 5 0 0 1 10 0V2Z" fill={ink} />
        <path
          d="M-18-19h5v9h-5zm27 0h5v9H9zM-5-12a3 3 0 0 1 6 0v2h-6Z"
          data-motion="window"
          fill={light}
        />
        <path d="M-25-30a25 25 0 0 1 50 0Z" fill={copper} />
        <path d="M-25-30a25 25 0 0 1 25-25Q-16-49-16-30Z" fill="#bfe1d7" />
        <path d="M0-55Q12-51 12-30H25A25 25 0 0 0 0-55" fill={ink} opacity=".42" />
        <path
          d="M-14-30Q-14-49-3-55L3-55Q-5-49-5-30Z"
          fill={ink}
          stroke="#afdad8"
          strokeWidth="1.2"
        />
        <path d="M-27-30h54" stroke={ink} strokeWidth="3" />
        <path d="M-27-32h52" stroke={cream} strokeWidth="1.4" />
      </g>
      {[
        [588, 130, 0.62],
        [603, 122, 0.86],
        [697, 128, 0.73],
        [710, 138, 1.05],
        [722, 139, 0.65],
      ].map(([x, y, size]) => (
        <use
          key={x}
          href={`#${tree}`}
          transform={`translate(${x} ${y}) scale(${size}) translate(0 -45)`}
          fill={ink}
        />
      ))}
      {!plan.openSky && (
        <g fill={cream}>
          <path d="M627 31l1.6 6.4L635 39l-6.4 1.6L627 47l-1.6-6.4L619 39l6.4-1.6Z" />
          <circle cx="655" cy="30" r="1.8" />
          <circle cx="668" cy="39" r="1.5" />
          <circle cx="648" cy="49" r="1.6" />
          {night && <path d="M627 39l28-9 13 9-20 10Z" fill="none" stroke={cream} opacity=".45" />}
        </g>
      )}
    </g>
  )
}

function Landmark(props: Props): JSX.Element | null {
  const { place, variation, ink, fill, night, season, tree } = props
  const light = night ? amber : cream
  switch (place) {
    case 'observatory':
      return <Observatory {...props} />
    case 'harbor':
      return (
        <g transform="translate(652 139)">
          <path d="M-90 8l26-6 28-14 40-2 21-7 43 19 24 10Z" fill={fill} />
          <path d="M-88 8l36-5 25-10 30-3 33-4 47 22Z" fill={ink} />
          <g transform="translate(0 -6) scale(.86)">
            {night && <path d="M0-78L-235-102V-56Z" fill={amber} opacity=".23" />}
            <path d="M-14 2L-8-72H8L14 2Z" fill={cream} />
            <path d="M-11-43L-10-60H10L11-43ZM-13-10L-12-27H12L13-10Z" fill="#ce6362" />
            <path d="M1 0l2-72h5L14 0Z" fill={ink} opacity=".25" />
            <path d="M-11-89H11V-70H-11ZM-16-88L0-101L16-88ZM-16-73H16V-69H-16Z" fill={ink} />
            <path d="M-7-85H7V-75H-7Z" fill={amber} />
            <path d="M-5-35v6m4-25v6M-3-13V0" stroke={ink} strokeWidth="4" />
            <path d="M-7-85h14v10H-7Z" stroke={light} strokeWidth="1.5" fill="none" />
          </g>
          <path d="M17-10v-17h26v17Z" fill={cream} />
          <path d="M12-26l9-9h16l10 9Z" fill="#bc5054" />
          <path d="M23-22h5v7h-5zm10 0h5v7h-5z" fill={night ? amber : ink} />
          <path d="M-78 12h42m-11 4h31m-7-4h18" stroke={fill} strokeWidth="2" opacity=".55" />
        </g>
      )
    case 'skyline':
      return (
        <g>
          {Array.from({ length: 19 }, (_, i) => {
            const x = 485 + i * 14,
              h = Math.floor(variation(i) * 39) + 15 + (i === 10 ? 29 : 0)
            return (
              <g key={i} transform={`translate(${x} ${128 - h})`}>
                <rect width="15" height={h} fill={i % 3 ? ink : fill} />
                <rect width="4" height={h} fill={cream} opacity=".13" />
                {i % 5 === 0 && <path d="M4 0v-6h3v-11h1v11h3V0" fill={ink} />}
                <path
                  stroke={light}
                  strokeWidth="2"
                  opacity={night ? 0.85 : 0.34}
                  strokeDasharray="2 4"
                  d={`M5 5v${h - 9}M10 6v${h - 9}`}
                />
                <path
                  d={`M1 ${h + 5}h11m-9 4h5m-2 4h8`}
                  stroke={night ? amber : fill}
                  strokeWidth="2"
                  opacity={0.15 + variation(i) * 0.45}
                />
              </g>
            )
          })}
          <path d="M459 131l39-7 73 3 55-4 38 3 52-5 62 10Z" fill={ink} />
        </g>
      )
    case 'windmills':
      return (
        <>
          <path d="M443 145Q535 117 609 126Q724 113 791 145Z" fill={fill} />
          {[524, 634, 710].map((x, i) => (
            <g
              key={x}
              transform={`translate(${x} ${i === 1 ? 138 : 128}) scale(${i === 1 ? 0.9 : 0.54})`}
            >
              <path d="M-14 0l7-57H7L14 0Z" fill={cream} />
              <path d="M2-56h5L14 0H6Z" fill={ink} opacity=".3" />
              <path d="M-10-54L0-67L10-54ZM-4 0v-12h8V0ZM-4-25h5v6h-5Z" fill={ink} />
              <g transform={`translate(0 -53) rotate(${variation(i) * 90})`}>
                {[0, 90, 180, 270].map((a) => (
                  <path key={a} transform={`rotate(${a})`} d="M0 0v-42h7v30H2V0" fill={ink} />
                ))}
                <circle r="3" fill={light} />
              </g>
            </g>
          ))}
          <path d="M417 147Q532 104 626 136Q722 120 808 147Z" fill={ink} />
        </>
      )
    case 'village':
      return (
        <>
          <path d="M451 144Q612 84 771 132V144Z" fill={fill} />
          {Array.from({ length: 8 }, (_, i) => {
            const x = 502 + i * 33,
              y = 131 + variation(i) * 6
            return (
              <g
                key={i}
                transform={`translate(${x} ${y}) scale(${0.56 + variation(i + 8) * 0.34})`}
              >
                <use href={`#${tree}`} transform="translate(-21 -61) scale(1.45)" fill={ink} />
                <path d="M-23 0V-29L-5-48L20-34L29-21V0Z" fill={i % 2 ? '#bd6460' : fill} />
                <path d="M12 0v-25h17V0Z" fill={ink} opacity=".38" />
                <path d="M14-35v-14h6v17Z" fill={ink} />
                <path
                  d="M-29-24L-7-52H13L34-24H12L-7-43L-24-24Z"
                  fill={season === 'winter' ? cream : ink}
                />
                <path d="M-17-20h7v9h-7zM2-20h7v9H2zM-9-33h6v6h-6Z" fill={light} />
                <path d="M-8 0v-15h7V0Z" fill={ink} />
              </g>
            )
          })}
          <path d="M441 146l79-18 54 3 42-4 55 6 76-8 40 21Z" fill={ink} />
          <path
            d="M526 151h82m-61 5h33m16 0h18m2-5h38"
            stroke={fill}
            strokeWidth="2"
            opacity=".55"
          />
        </>
      )
    case 'sailboats':
      return (
        <>
          {(props.hasOccasion ? [695, 757] : [508, 604, 654]).map((x, i) => (
            <g
              key={x}
              transform={`translate(${x} ${i === 1 ? 145 : 136 + variation(i) * 2}) scale(${i === 1 ? 0.82 : 0.48})`}
            >
              <path d="M-12 8l-58 2m66 5h24m-29 5h12" stroke={cream} strokeWidth="2" opacity=".8" />
              <path d="M-27 0H29L19 9H-18Z" fill={ink} />
              <path d="M1 0v-70" stroke={ink} strokeWidth="2" />
              <path d="M-2-4Q-20-2-29-5Q-11-26-2-63Z" fill={light} />
              <path d="M4-4H26L4-46ZM1-70l-14 4 14 3Z" fill="#e68265" />
            </g>
          ))}
        </>
      )
    default:
      return null
  }
}

export function TodayScenery(props: Props): JSX.Element {
  if (props.region !== 'original') return <AsianShore {...props} />
  const { place, season, variation, ink, tree, night, hasOccasion } = props
  const { plan, motif, children } = props
  const water = motif === 'ferry'
  const middle = water || motif === 'train' || motif === 'travel'
  const orchard = place === 'orchard'
  const trees = orchard ? 9 : place === 'lake' && !hasOccasion ? 29 : 13
  const tint = foliage[season]
  return (
    <>
      <TodayNature {...props} tint={tint} />
      {hasOccasion ? (
        // Leave the foreground open for the celebration. Move landmarks
        // to the far shore instead of stacking silhouettes in the phone crop.
        <g transform={plan.landmark} opacity={plan.openSky ? 0.94 : 0.74}>
          <Landmark {...props} />
        </g>
      ) : (
        <Landmark {...props} />
      )}
      {water && (
        // Reuse the lake's scene-space gradient, so a channel can curve
        // through a meadow without a second, brighter patch of water.
        <path fill={props.lake} d={`M402 155Q${plan.shipX - 60} 117 729 133L810 118V180H418Z`} />
      )}
      {middle && children}
      <path
        d={
          motif === 'train'
            ? 'M810 100Q751 129 714 165L665 180H810Z'
            : water
              ? 'M810 112Q735 130 694 159L638 180H810Z'
              : orchard || place === 'windmills'
                ? 'M0 180Q200 174 335 176Q550 109 725 136L810 80V180Z'
                : 'M810 93Q725 126 643 155L582 180H810Z'
        }
        fill={ink}
      />
      {Array.from({ length: trees }, (_, i) => {
        const x = orchard ? 487 + i * 38 + variation(i + 16) * 14 : 810 - (trees - i) * 6
        if (hasOccasion && Math.abs(x - plan.shoreX) < 82) return null
        if (middle && orchard && x < 718) return null
        const y = orchard
          ? Math.max(143 + variation(i + 29) * 16, 161 - (x - 487) * 0.17)
          : (water || motif === 'train' ? 119 : 98) + (810 - x) * 0.39
        const size = orchard
          ? (0.55 + i * 0.06 + variation(i) * 0.35) * (hasOccasion ? 0.54 : 1)
          : 0.32 + i / trees + variation(i) * 0.45
        return orchard ? (
          <g key={i} transform={`translate(${x} ${y}) scale(${size})`}>
            <g fill={tint} opacity={(night ? 0.36 : 0.74) + variation(i + 55) * 0.24}>
              <circle cx="-11" cy="-39" r="14" />
              <circle cx="9" cy="-41" r="17" />
              <circle cx="-3" cy="-53" r="16" />
              <circle cx="-6" cy="-55" r="13" fill={cream} opacity=".35" />
            </g>
            <path d="M-3 0L0-46L3 0ZM0-23l-16-18L1-27l14-17L1-22Z" fill={ink} />
            {season === 'summer' && (
              <path
                d="M-12-47h.1m17-9h.1m8 16h.1"
                stroke="#e97154"
                strokeWidth="5"
                strokeLinecap="round"
              />
            )}
          </g>
        ) : (
          <g key={i} transform={`translate(${x} ${y - 40 * size}) scale(${size})`}>
            <use href={`#${tree}`} fill={ink} />
            <path
              d="M0 0l-4 12 3-2 2 3 3-1Z"
              fill={tint}
              opacity={season === 'winter' ? 0.94 : 0.48}
            />
          </g>
        )
      })}
      {!middle && children}
      {Array.from({ length: season === 'winter' ? 46 : 18 }, (_, i) => {
        const x = 410 + variation(i + 100) * 395,
          y = variation(i + 180) * 174
        if (season === 'summer' && !night) return null
        if (motif === 'travel' && Math.abs(x - plan.planeX) < 54 && Math.abs(y - plan.planeY) < 25)
          return null
        if (night && season !== 'winter' && y < 91) return null
        return (
          <ellipse
            key={i}
            cx={x}
            cy={y}
            rx={0.7 + variation(i) * 1.6}
            ry={season === 'winter' ? 1.5 : 3}
            transform={`rotate(${variation(i) * 160} ${x} ${y})`}
            fill={season === 'summer' ? amber : tint}
            opacity={0.4 + variation(i) * 0.6}
          />
        )
      })}
    </>
  )
}
