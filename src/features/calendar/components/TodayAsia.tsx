import type { JSX, ReactNode } from 'react'
import type { Landscape, Motif } from '../lib/todayArtwork'
import type { Composition, Phase } from '../lib/todayComposition'

interface Scene extends Landscape {
  plan: Composition
  phase: Phase
  motif?: Motif
  ink: string
  fill: string
}

const cream = '#fff3d4'
const gold = '#ffd276'
const vermilion = '#d75136'
const petals = { winter: '#e3eff7', spring: '#ffb6ca', summer: '#51a184', autumn: '#da543a' }

// Soft, broken silhouettes instead of the alpine ridgeline. Keep the centre
// of the upper sky open when the day's focus is a plane or fireworks.
export function AsianHorizon({
  place,
  plan,
  ink,
  fill,
  phase,
  season,
  variation,
  region,
}: Scene): JSX.Element {
  const { focusX, focusScale, tropical, monsoon } = plan
  const night = phase === 'night'
  const mist = night ? '#a1b6d2' : cream
  const jungle = night ? '#19374c' : phase === 'day' ? '#297a70' : fill
  const limestone = place === 'guilin' || place === 'phangNga'
  const thaiBay = place === 'phangNga'
  const haze = region === 'china' || place === 'chiangMai'
  return (
    <>
      {monsoon && (
        <g fill={ink} opacity={night ? 0.32 : 0.17}>
          <path d="M0 0H810V13Q776 21 744 15T678 17L731 9Q599 21 495 12T305 24H0Z" />
          <path d="M320 45Q363 25 391 37Q406 29 444 39L507 45Z" />
        </g>
      )}
      <path
        d="M0 82Q182 33 288 75T464 81Q516 59 582 91T725 71Q765 49 810 60V130H0Z"
        fill={tropical ? jungle : fill}
        opacity=".33"
      />
      {place === 'fuji' && (
        <g transform={`translate(${focusX} 121) scale(${focusScale})`}>
          <path
            fill={fill}
            d="M-188 0Q-106-15-64-48L-31-80-16-93-8-91 1-94 15-92 32-76Q87-21 177 0Z"
          />
          <path fill={ink} opacity=".45" d="M1-94L15-92 32-76Q87-21 177 0H64L35-20 1-71-17-31Z" />
          <path
            fill={night ? '#b8cee6' : cream}
            d="M-64-48L-31-80-16-93-8-91 1-94 15-92 32-76 59-52 37-62 44-48 18-68 23-49 10-63 1-50-6-68-22-48-18-66-36-54-29-65Z"
          />
          <path fill={mist} opacity=".52" d="M-121-24L-14-79-73-37ZM15-75L68-29 49-41Z" />
          <path stroke={mist} opacity=".6" strokeWidth="2" d="M-130-41h74m-23 4h50m61 8h79" />
        </g>
      )}
      {limestone &&
        [0, 1].map((layer) => (
          <g key={layer} fill={thaiBay ? jungle : ink} opacity={layer ? 0.82 : 0.35}>
            {Array.from({ length: 10 }, (_, i) => {
              const x = 35 + i * 87 + variation(i + layer * 16) * 36
              const width = 36 + variation(i + 26) * 42
              const inGap = Math.abs(x - 630) < 85
              const height = (inGap ? 18 : 35) + variation(i + layer * 30) * (inGap ? 18 : 52)
              return (
                <path
                  key={i}
                  transform={`translate(${x} 122) scale(${width / 50} ${height / 100})`}
                  d={
                    thaiBay
                      ? 'M-52 0L-35-9-24-69-8-96 4-100 20-91 24-70 34-56 31-20 49 0Z'
                      : 'M-61 0Q-31-10-24-63C-16-112 12-113 22-69Q30-19 56 0Z'
                  }
                />
              )
            })}
          </g>
        ))}
      {limestone && (
        <g transform={`translate(${focusX} 122) scale(${focusScale})`}>
          <path
            fill={jungle}
            d={
              thaiBay
                ? 'M-44 0L-32-17-37-62-24-93-9-100 5-94 19-98 33-78 27-48 35-36 25-7 42 0Z'
                : 'M-72 0Q-33-10-31-66Q-24-106-7-105Q17-108 24-55Q31-12 69 0Z'
            }
          />
          <path fill={ink} opacity=".55" d="M-8-94L9-71 4-31 16-52 21-14 32-1H-12L-17-16-7-45Z" />
          <path fill={mist} opacity=".32" d="M-24-76L-14-89-19-58-26-37ZM-14-46L-20-10-24-13Z" />
          {thaiBay && (
            <path d="M-33-6L-23-15-8-16 7-11 27-14 24 1H-36Z" fill={night ? fill : '#bcb497'} />
          )}
        </g>
      )}
      {haze && (
        <g fill={mist} opacity={phase === 'dawn' ? 0.45 : 0.24}>
          <path d="M0 88Q246 113 440 92T810 90V100Q644 91 487 104T0 100Z" />
          <path d="M302 113Q505 95 596 106T810 99L810 118Z" />
        </g>
      )}
      {!limestone && (
        <path
          d="M0 96Q184 50 368 93T555 108T731 88L810 74V123H0Z"
          fill={tropical ? jungle : fill}
          opacity=".72"
        />
      )}
      {place === 'greatWall' && (
        <Wall ink={ink} night={night} plan={plan} winter={season === 'winter'} />
      )}
      <path
        fill={tropical ? jungle : ink}
        opacity=".7"
        d="M0 82Q199 46 361 103T554 121H0ZM810 84Q742 101 664 121H810Z"
      />
    </>
  )
}

function Wall({
  ink,
  night,
  plan,
  winter,
}: {
  ink: string
  night: boolean
  plan: Composition
  winter: boolean
}): JSX.Element {
  const stone = night ? '#7084a2' : winter ? '#d8dfdf' : '#ccaa84'
  const rampart =
    'M0 94Q129 50 263 82Q327 47 381 76T478 78Q506 75 551 92T625 65Q661 34 706 57T826 34'
  return (
    <g transform={plan.recessed ? 'translate(-80 46) scale(1.13 .63)' : undefined}>
      <path d={`${rampart}V128H0Z`} fill={ink} />
      <path d={rampart} stroke={stone} strokeWidth="11" fill="none" />
      <path
        d={rampart}
        stroke={ink}
        opacity=".6"
        strokeWidth="3"
        transform="translate(0 3)"
        fill="none"
      />
      <path
        d={rampart}
        transform="translate(0 -7)"
        stroke={stone}
        strokeWidth="4"
        strokeDasharray="4 3"
        fill="none"
      />
      {[
        [337, 63, 0.48],
        [478, 78, 0.65],
        [602, 84, 0.87],
        [674, 48, 1.04],
        [783, 55, 0.81],
      ].map(([x, y, k]) => (
        <g key={x} transform={`translate(${x} ${y}) scale(${k})`}>
          <path d="M-18 10L-14-21H14L18 10Z" fill={stone} />
          <path d="M7 10V-21H14L18 10Z" fill={ink} opacity=".38" />
          <path d="M-21-19L-10-30H10L21-19ZM-18-20H18V-17H-18Z" fill={ink} />
          <path d="M-10-6v-6h5v6ZM0-6v-6h5v6Z" fill={night ? gold : ink} />
        </g>
      ))}
    </g>
  )
}

function Pagoda({ ink, night, snow }: { ink: string; night: boolean; snow: boolean }): JSX.Element {
  return (
    <g>
      <path d="M0-122V-83" stroke={ink} strokeWidth="3" />
      <circle cy="-115" r="3" fill={gold} />
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i} transform={`translate(0 ${-19 * i}) scale(${1 - i * 0.1} 1)`}>
          <path d="M-19 1V-19H19V1Z" fill={night ? '#703e53' : '#ab503a'} />
          <path d="M-14-8H14" stroke={night ? gold : cream} strokeWidth="8" strokeDasharray="4 4" />
          <path d="M-34-18Q-21-13-6-27H6Q21-13 34-18L26-12H-26Z" fill={ink} />
          <path
            d="M-34-18Q-21-13-6-27H6Q21-13 34-18"
            fill="none"
            stroke={snow ? cream : gold}
            strokeWidth={snow ? 3 : 1.3}
          />
        </g>
      ))}
    </g>
  )
}

function Longtail({ ink, night }: { ink: string; night: boolean }): JSX.Element {
  return (
    <g>
      <path d="M-53-11Q15 1 43-12L53-29 57-30 49-9 37 0H-39Z" fill={night ? ink : '#853e31'} />
      <path d="M-48-8Q8 2 44-8L54-25" fill="none" stroke={gold} strokeWidth="2" />
      <path d="M-29-9V-25M17-8V-25M-39-12L-64 4" stroke={ink} strokeWidth="2" />
      <path d="M-37-23L-31-29H16L25-23Z" fill={night ? '#a8836c' : vermilion} />
      <path d="M52-24L66-16 52-19 47-8Z" fill={vermilion} />
      <path d="M-72 3H28M-21 7H17M-46 11H-29" stroke={cream} strokeWidth="1.7" opacity=".7" />
    </g>
  )
}

export function RegionalBoat({ ink, night }: { ink: string; night: boolean }): JSX.Element {
  return (
    <g data-boat="longtail" transform="translate(-6 0) scale(.92)">
      <Longtail ink={ink} night={night} />
    </g>
  )
}

function Waterfront({
  place,
  plan,
  phase,
  season,
  ink,
  fill,
  motif,
  variation,
}: Scene): JSX.Element | null {
  const night = phase === 'night'
  const { focusX, focusScale, recessed } = plan
  const anchor = `translate(${focusX} 123) scale(${focusScale})`
  switch (place) {
    case 'fuji':
      return (
        <g transform={`translate(${focusX} 122) scale(${focusScale} .48)`} opacity=".38">
          <path d="M-157 0Q-85 21-16 92H15Q81 24 157 0Z" fill={fill} />
          <path d="M-44 66L-20 73-12 63 0 74 9 60 17 70 35 65 15 92H-16Z" fill={cream} />
          <path d="M-109 14H32M-37 33H94M-62 47H17M-32 81H11" stroke={cream} strokeWidth="3" />
        </g>
      )
    case 'kyoto':
      return (
        <>
          <path fill={fill} d="M0 120Q338 73 519 105T810 89V180H0Z" />
          <g transform={`${anchor} scale(.84)`}>
            <Pagoda ink={ink} night={night} snow={season === 'winter'} />
          </g>
          {[0, 1].map((row) => (
            <g key={row} transform={`translate(${row * 25} ${row * 27})`}>
              {Array.from({ length: 14 }, (_, i) => {
                const y = 118 + variation(40 + i + row * 14) * 13
                return (
                  <g key={i} transform={`translate(${80 + i * 56} ${y})`}>
                    <path d="M-29 0H29V48H-29Z" fill={i % 2 ? ink : fill} />
                    <path d="M-36 2L-19-12H22L36 2Z" fill={ink} />
                    <path
                      d="M-34 2H33"
                      stroke={season === 'winter' ? cream : '#c19476'}
                      strokeWidth={season === 'winter' ? 3 : 1}
                    />
                    <path
                      d="M-20 12H22"
                      stroke={night ? gold : cream}
                      opacity={night ? 0.9 : 0.47}
                      strokeDasharray="5 3"
                      strokeWidth="9"
                    />
                    {night && <ellipse cx="22" cy="9" rx="4" ry="6" fill="#ff7545" />}
                  </g>
                )
              })}
            </g>
          ))}
        </>
      )
    case 'miyajima':
      return (
        <>
          <g transform={`translate(${recessed ? 740 : 489} 122) scale(.38)`}>
            <path d="M-137 3Q-12-52 120 3Z" fill={ink} />
            <Pagoda ink={ink} night={night} snow={false} />
          </g>
          <g transform={`translate(${focusX} 142) scale(${focusScale})`}>
            <path
              d="M-44-78L-48 0H-36L-33-78ZM44-78L48 0H36L33-78ZM-56-60H56V-53H-56ZM-9-77H9V-55H-9Z"
              fill={night ? '#bd5344' : vermilion}
            />
            <path d="M-69-86Q0-78 69-86L62-76Q0-68-62-76Z" fill={vermilion} />
            <path
              d="M-74-93Q0-83 74-93L68-85Q0-76-68-85ZM-48-9H-36V0H-48ZM36-9H48V0H36Z"
              fill={ink}
            />
            <path d="M-5-70H5V-60H-5Z" fill={gold} />
            {[-42, 42].map((x) => (
              <g key={x} transform={`translate(${x} 0)`}>
                <path d="M-17 1V-27M17 1V-27M-21-19H21" stroke={vermilion} strokeWidth="5" />
                <path
                  d="M-22 4H23M-8 9H12M-12 15H3M-5 21H8M-10 26H4"
                  stroke={vermilion}
                  opacity=".58"
                  strokeWidth="3"
                />
              </g>
            ))}
          </g>
        </>
      )
    case 'phangNga':
    case 'samui':
      return motif ? null : (
        <g transform={`translate(${place === 'samui' ? 579 : 552} 147) scale(.65)`}>
          <Longtail ink={ink} night={night} />
        </g>
      )
    case 'chiangMai':
      return (
        <>
          <path d="M0 105Q214 87 367 111T654 109Q734 81 810 100V180H0Z" fill={fill} />
          <g transform={anchor}>
            {[-52, 44, 0].map((x, i) => (
              <g key={x} transform={`translate(${x} 0) scale(${[0.55, 0.69, 1][i]})`}>
                <path
                  d="M-31 0V-10H-25V-18H-19V-24Q-24-36-11-48L-6-59H6L11-48Q24-36 19-24V-18H25V-10H31V0Z"
                  fill={night ? '#d78b46' : '#eaa54e'}
                />
                <path d="M-10-57L0-104 10-57ZM-18-22Q-24-36-6-54Q-12-33-6-22Z" fill={gold} />
                <path
                  d="M-29-10H29M-22-17H22M-19-24H19M-9-55H9M-7-62H7M-5-70H5"
                  stroke={cream}
                  strokeWidth="2"
                />
                <path d="M0-104V-110" stroke={gold} strokeWidth="2" />
              </g>
            ))}
          </g>
          <path d="M0 127Q263 107 409 122T704 114L810 80V180H0Z" fill={ink} />
          <path
            d="M0 133Q258 96 442 136T810 121Q658 160 420 146T0 133"
            fill={cream}
            opacity={night ? 0.11 : 0.32}
          />
        </>
      )
    case 'guilin':
      return motif ? null : (
        <g transform="translate(580 147)" fill={ink}>
          <path d="M-41-3H41L34 1H-34Z M-17-4Q-16-22 5-18L11-4ZM19-4L21-24 26-4Z" />
          <path d="M14-22L21-28 29-22Z" fill={gold} />
          <path d="M12-28L42 4M-34 5H30M-9 10H15" stroke={ink} strokeWidth="1.5" />
        </g>
      )
    case 'westLake':
      return (
        <>
          <g transform={`translate(${recessed ? 458 : 503} 122) scale(.43)`}>
            <Pagoda ink={ink} night={night} snow={false} />
          </g>
          <g transform={`translate(${focusX} 136) scale(${focusScale})`}>
            <path fill={ink} d="M-142 0Q-61-9-47-26Q0-73 47-26Q61-9 142 0H39A39 30 0 0 0-39 0Z" />
            <path
              d="M-142 0Q-61-9-47-26Q0-73 47-26Q61-9 142 0"
              fill="none"
              stroke={night ? '#abb5ca' : cream}
              strokeWidth="5"
            />
            <path
              d="M-38 2Q0 53 38 2M-113 5H-46M51 7H96"
              fill="none"
              stroke={ink}
              opacity=".38"
              strokeWidth="5"
            />
          </g>
          {motif === 'lanterns' &&
            [599, 630, 659].map((x) => (
              <path
                key={x}
                transform={`translate(${x} 143)`}
                d="M-8 0H7M-5 5H10M-4 10H6M-1 16H4"
                stroke={gold}
                strokeWidth="3"
                opacity=".8"
              />
            ))}
        </>
      )
    default:
      return null
  }
}

function Frame({ region, place, season, phase, ink, variation, motif }: Scene): JSX.Element {
  const night = phase === 'night'
  const shade = night ? ink : petals[season]
  const edge = motif ? 738 : 712
  if (region === 'japan')
    return (
      <g>
        <path d={`M810 34Q763 57 ${edge} 30Q772 72 810 51Z`} fill={ink} />
        {Array.from({ length: 22 }, (_, i) => {
          const x = edge - 22 + variation(240 + i) * (850 - edge),
            y = 29 + variation(300 + i) * 28 + (x - edge) * 0.12
          return (
            <g key={i} transform={`translate(${x} ${y}) scale(${0.45 + variation(270 + i)})`}>
              {season === 'autumn' ? (
                <path
                  d="M0-14L3-6 10-10 8-3 15-3 5 5 6 10 0 7-6 10-5 5-15-3-7-3-11-10-3-6Z"
                  fill={i % 2 ? '#cc4236' : '#f69042'}
                />
              ) : (
                <path
                  d="M0-6C-11-21-21-1-8 2C-16 14-1 17 1 7C7 17 21 5 9 0C18-12 5-16 0-6Z"
                  fill={i % 3 ? petals[season] : shade}
                  opacity={night ? 0.57 : 0.94}
                />
              )}
              {season === 'spring' && <circle r="2.3" fill="#c45477" />}
            </g>
          )
        })}
      </g>
    )
  if (region === 'thailand')
    return (
      <>
        <path
          d={`M${motif ? 648 : 555} 180Q696 142 810 137V180Z`}
          fill={place === 'samui' && !night ? '#ffe1a3' : ink}
        />
        {[0, 1].map((i) => (
          <g
            key={i}
            transform={`translate(${i ? 802 : motif ? 780 : 756} ${i ? 150 : 155}) scale(${i ? 0.62 : motif ? 0.83 : 0.94})`}
          >
            <path d="M-4 0Q-4-85-59-111Q2-93 7 0Z" fill={ink} />
            <g transform="translate(-53 -108)" fill={ink}>
              {[-46, -12, 32, 63, 109, 155, 201].map((a) => (
                <path
                  key={a}
                  transform={`rotate(${a})`}
                  d="M0 0Q30-33 67 0L45-7 48-2 34-8 37-3 23-7 26-3 12-4Z"
                />
              ))}
              <circle cy="4" r="6" />
              <circle cx="10" cy="6" r="5" />
            </g>
          </g>
        ))}
      </>
    )
  if (place === 'westLake')
    return (
      <>
        <path d="M810 5Q769 23 691 14Q750 32 810 20Z" fill={ink} />
        {Array.from({ length: 14 }, (_, i) => {
          const x = 698 + i * 9,
            y = 16 + Math.sin(i / 5) * 6
          const length = 36 + variation(i) * 73
          const lean = variation(55 + i) * 30 - 21
          const color = night
            ? ink
            : season === 'autumn'
              ? '#998147'
              : season === 'winter'
                ? '#708999'
                : '#457f67'
          return (
            <g key={i} transform={`translate(${x} ${y}) scale(1 ${length / 90})`} fill={color}>
              <path d={`M0 0Q${lean + 12} 43 ${lean} 90Q${lean + 7} 35 0 0`} />
              {[0.22, 0.39, 0.61, 0.8].map((t, j) => {
                const dx = 2 * t * (1 - t) * (lean + 10) + t * t * lean
                return (
                  <path
                    key={j}
                    transform={`translate(${dx} ${t * 89}) scale(${j % 2 ? 1 : -1} 1)`}
                    d="M0 0Q9 5 7 19Q1 12 0 0"
                  />
                )
              })}
            </g>
          )
        })}
        {season !== 'winter' &&
          [497, 711, 747, 778].map((x) => (
            <g key={x} transform={`translate(${x} ${167 + variation(x) * 10})`}>
              <ellipse rx="18" ry="4" fill={ink} />
              <path d="M0 0Q-10-1-12-12L-4-8 0-17 4-8 12-12Q10-1 0 0Z" fill="#f190aa" />
            </g>
          ))}
      </>
    )
  return (
    <g fill={ink}>
      <path d="M675 180L745 157 810 135V180Z" />
      {[740, 770, 801].map((x, i) => (
        <g key={x} transform={`translate(${x} ${163 - 9 * i}) rotate(${i * 8 - 14})`}>
          <path d="M0 0V-114" stroke={ink} strokeWidth="5" strokeDasharray="20 2" />
          {[-90, -65, -41].map((y) => (
            <path
              key={y}
              transform={`translate(0 ${y})`}
              d="M0 0Q-29-3-39-21Q-13-15 0 0Q11-25 34-28Q25-13 0 0Q20-7 35 9Q14 9 0 0"
            />
          ))}
        </g>
      ))}
    </g>
  )
}

export function AsianShore(props: Scene & { children: ReactNode; lake: string }): JSX.Element {
  const { children, phase, season, region, plan, variation, motif } = props
  const night = phase === 'night'
  const rain = plan.monsoon
  const snow = !plan.tropical && season === 'winter'
  const petalsInAir = region === 'japan' && (season === 'spring' || season === 'autumn')
  return (
    <>
      <Waterfront {...props} />
      {motif === 'ferry' && <path d="M0 133Q225 118 476 131T810 126V180H0Z" fill={props.lake} />}
      {children}
      <Frame {...props} />
      {(rain || snow || petalsInAir) && (
        <g fill={snow ? cream : petals[season]} opacity={night ? 0.5 : 0.8}>
          {Array.from({ length: rain ? 39 : snow ? 36 : 20 }, (_, i) => {
            const x = 360 + variation(401 + i) * 450,
              y = variation(501 + i) * 174
            if (motif && x > 550 && x < 685) return null
            if (rain) return <path key={i} d={`M${x} ${y}l-4 9`} stroke={cream} opacity=".45" />
            return (
              <ellipse
                key={i}
                cx={x}
                cy={y}
                rx={snow ? 1.5 : 3}
                ry="1.4"
                transform={`rotate(${variation(601 + i) * 150} ${x} ${y})`}
              />
            )
          })}
        </g>
      )}
    </>
  )
}
