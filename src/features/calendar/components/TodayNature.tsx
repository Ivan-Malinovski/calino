import type { JSX } from 'react'
import type { Landscape } from '../lib/todayArtwork'

interface NatureProps extends Landscape {
  hasOccasion: boolean
  night: boolean
  tree: string
  ink: string
  fill: string
  tint: string
}

// Draw the far bank above the water, but behind the near bank and its trees.
// Move prominent silhouettes out of the middle when the occasion needs that space.
export function TodayNature({
  place,
  hasOccasion,
  night,
  season,
  variation,
  tree,
  ink,
  fill,
  tint,
}: NatureProps): JSX.Element | null {
  const foam = night ? '#adbede' : '#f8faf2'
  const grass = season === 'winter' ? foam : season === 'autumn' ? '#ce8657' : '#72ae91'
  const shore = night ? '#917e93' : '#f2cb96'
  switch (place) {
    case 'fjord':
      return (
        <>
          <path
            fill={fill}
            d="M0 70L171 44 304 56 438 27 479 31 492 72 534 94 555 119 608 128H0ZM810 20L761 24 721 53 710 86 655 127H810Z"
          />
          <path
            fill={ink}
            d="M0 84L191 68 301 62 460 46 474 86 508 115 557 135H0ZM810 19L753 50 738 98 695 132H810Z"
          />
          <path
            fill={foam}
            opacity=".8"
            d="M710 86L721 53 761 24 810 20 781 29 762 28 751 41 737 44 728 56Z"
          />
          <path
            fill={fill}
            opacity=".5"
            d="M440 136H563L512 140 535 144 475 149ZM800 132H691L711 138 687 142 757 146Z"
          />
          <path
            stroke={foam}
            strokeWidth="1.5"
            opacity=".7"
            d="M503 142h45m-8 5h28m74-15h49m-22 5h23"
          />
        </>
      )
    case 'falls':
      return (
        <g transform={hasOccasion ? 'translate(-115 19) scale(1 .865)' : undefined}>
          <path
            fill={fill}
            d="M0 71L199 34 331 52 533 81 549 67 588 57 619 65 642 64 666 89 713 109 772 137H0Z"
          />
          <path fill={ink} d="M0 97L226 82 345 96 556 82 604 70 645 76 683 128 731 140H0Z" />
          <path
            fill={night ? '#6886b1' : '#9ad9ef'}
            d="M600 67Q615 64 640 65L636 102 644 113 648 141H594L604 114 598 101Z"
          />
          <path
            fill={foam}
            d="M597 66H641L628 69 623 119 621 73 615 114 612 77 608 131 602 91 603 69ZM579 141Q580 134 598 134Q602 125 614 132Q622 121 636 131Q654 126 662 140Z"
          />
          <path
            stroke={foam}
            strokeLinecap="round"
            strokeWidth="2"
            d="M570 144h81m-50 5h29m-36 4h16"
          />
          {[549, 562, 575, 656].map((x, i) => (
            <use
              key={x}
              href={`#${tree}`}
              transform={`translate(${x} ${[71, 67, 65, 83][i]}) scale(.65) translate(0 -45)`}
              fill={ink}
            />
          ))}
        </g>
      )
    case 'meadow':
    case 'dunes': {
      const dunes = place === 'dunes'
      return (
        <>
          <path fill={ink} d="M0 95Q154 50 250 85Q393 160 563 117T810 94V180H0Z" />
          <g opacity={night ? 0.46 : 0.94} fill={dunes ? shore : grass}>
            <path d="M0 99Q154 54 267 91Q405 163 563 117T810 94V180H0Z" />
            <path
              d="M0 117Q230 168 390 113Q500 90 611 129T810 142V180H0Z"
              fill={ink}
              opacity=".4"
            />
            <path d="M0 155Q186 126 399 155Q572 147 640 121T810 98V180H0Z" />
            <path
              d="M569 180Q674 148 625 137T649 118Q598 130 645 137T613 180Z"
              fill={dunes ? foam : shore}
              opacity=".83"
            />
          </g>
          {Array.from({ length: 25 }, (_, i) => {
            const x = 482 + variation(i) * 270,
              y = 131 + variation(i + 45) * 45
            if (hasOccasion && Math.abs(630 - x) < 60) return null
            return (
              <g key={i} transform={`translate(${x} ${y}) scale(${0.45 + variation(i + 90)})`}>
                <path d="M0 0l-5-7 5 4 2-11 1 11 5-6-4 9Z" fill={ink} opacity=".7" />
                {!dunes && (
                  <circle cx="2" cy="-12" r="3" fill={[foam, tint, '#ffcb68', '#ed88ab'][i % 4]} />
                )}
              </g>
            )
          })}
        </>
      )
    }
    case 'islands':
    case 'forest': {
      const forest = place === 'forest'
      return (
        <>
          {(forest
            ? [
                [510, 145, 1.35],
                [656, 132, 1],
                [745, 151, 1.4],
              ]
            : [
                [482, 136, 0.75],
                [648, 126, 0.54],
                [593, 153, 0.98],
              ]
          ).map(([x, y, size], i) => (
            <g key={x} transform={`translate(${x} ${y}) scale(${size})`}>
              <path fill={i === 1 ? fill : ink} d="M-76 0Q-35-16 0-11T71 0Z" />
              {Array.from({ length: forest ? 20 : 5 }, (_, j) => {
                const dx = (j / (forest ? 19 : 4) - 0.5) * 93
                const h = (forest ? 0.65 : 0.26) + variation(i * 20 + j) * (forest ? 1.15 : 0.65)
                if (hasOccasion && Math.abs(x + dx * size - 630) < 71) return null
                return (
                  <use
                    key={j}
                    href={`#${tree}`}
                    fill={i === 1 ? fill : ink}
                    transform={`translate(${dx} -4) scale(${h}) translate(0 -45)`}
                  />
                )
              })}
              <path d="M-52 4h90m-62 4h74m-60 5h34" stroke={ink} strokeWidth="2" opacity=".58" />
            </g>
          ))}
        </>
      )
    }
    case 'cliffs':
      return (
        <g transform={hasOccasion ? 'translate(84 0)' : undefined}>
          <path
            fill={ink}
            fillRule="evenodd"
            d="M810 66L740 54 708 63 650 73 616 93 602 137H810ZM634 138Q659 57 695 138Z"
          />
          <path
            fill={shore}
            opacity=".84"
            d="M602 137L616 93 650 73 681 67 655 87 635 105 621 136ZM694 87L737 65 707 135 703 112Z"
          />
          <path fill={grass} d="M606 99Q620 69 677 60T810 44V74Q709 54 646 86Z" />
          <path d="M581 138h63m-31 6h37m26-6h27m-58 11h29" stroke={foam} strokeWidth="2" />
        </g>
      )
    case 'marsh':
      return (
        <>
          <path
            fill={grass}
            d="M335 149Q462 113 580 141L534 145 552 151 359 155ZM637 155Q708 132 810 119V170Z"
          />
          {Array.from({ length: 21 }, (_, i) => {
            const x = i < 13 ? 462 + variation(i) * 90 : 706 + variation(i) * 66
            return (
              <g
                key={i}
                transform={`translate(${x} ${143 + variation(i + 30) * 8}) rotate(${variation(i + 50) * 30 - 15}) scale(${0.4 + variation(i + 65)})`}
              >
                <path d="M-2 0L-8-19 -1-7 0-36 2-5 8-24 2 0Z" fill={ink} />
                <rect x="-2" y="-36" width="4" height="13" rx="2" fill={shore} />
              </g>
            )
          })}
          {[0, 1, 2].map((i) => (
            <g
              key={i}
              transform={`translate(${(hasOccasion ? 530 : 625) + i * 19} ${123 + 6 * i}) scale(${1 - i * 0.17})`}
            >
              <path d="M-11 0Q-8-9 4-6L12-8Q10 1-3 1Z" fill={foam} />
              <circle cx="-8" cy="-7" r="4" fill={ink} />
              <path d="M-11-8l-6 2 6 1Z" fill={shore} />
            </g>
          ))}
        </>
      )
    default:
      return null
  }
}
