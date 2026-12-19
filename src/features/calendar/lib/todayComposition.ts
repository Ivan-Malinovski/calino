import type { Landscape, Motif } from './todayArtwork'

export type Phase = 'dawn' | 'day' | 'dusk' | 'night'

// The high ridge is shared by the SVG and the flight-path calculation. All
// measurements are in the original 810 × 180 landscape, before phone cropping.
const ridge = [
  [509, 81],
  [578, 100],
  [635, 70],
  [654, 78],
  [730, 38],
  [810, 75],
]
export const ridgePath = `M0 48L270 90 348 49 389 71 411 63 472 90 ${ridge.join(' ')}V180H0Z`

function ridgeHeight(x: number) {
  const i = ridge.findIndex(([right]) => right >= x)
  const [a, top] = ridge[i - 1]
  const [b, bottom] = ridge[i]
  return top + ((bottom - top) * (x - a)) / (b - a)
}

export function composition(
  { place, variation, region, season }: Landscape,
  phase: Phase,
  motif?: Motif
) {
  const flight = motif === 'travel'
  const night = phase === 'night'
  const openSky = flight || motif === 'fireworks'
  const valley = place === 'forest' || place === 'falls' || place === 'fjord'
  const field =
    place === 'dunes' || place === 'meadow' || place === 'orchard' || place === 'windmills'
  const regional = region !== 'original'
  const tropical = region === 'thailand'
  const monsoon = tropical && (season === 'summer' || season === 'autumn')
  // The hero landmark, framing vegetation and sky all use the same gap.
  // Move tall subjects out of the flight corridor; keep the waterline fixed.
  const recessed = !!motif && motif !== 'train' && motif !== 'road'
  const focusX = (recessed ? 521 : 629) + (variation(80) - 0.5) * 12
  const focusScale = recessed ? (openSky ? 0.74 : 0.69) : 1
  const lightX = regional
    ? (recessed ? 537 : 529) + variation(51) * 12
    : !motif
      ? 532 + variation(51) * 64
      : openSky && valley
        ? 535 + variation(51) * 14
        : 506 + variation(51) * 32
  const lightY = regional
    ? night
      ? 35
      : phase === 'day'
        ? 45
        : 66
    : (night ? 44 : phase === 'day' ? 60 : 86) - (motif && valley && !night ? 17 : 0)
  const lightRadius = regional ? (night ? 14 : 22) : openSky ? (night ? 17 : 26) : night ? 26 : 33

  // Keep the fuselage inside the phone crop, with a clear strip of sky for
  // the wing and a shorter vapour trail when flying away from the moon.
  const planeX = Math.max(lightX + lightRadius + 51, 611 + variation(61) * 20)
  const scale = (valley || regional ? 0.53 : 0.61) + variation(62) * 0.09
  const ceiling = Math.min(ridgeHeight(planeX - 18), ridgeHeight(planeX), ridgeHeight(planeX + 32))
  const planeY = regional ? 34 + variation(63) * 6 : Math.min(ceiling - 23, 36 + variation(63) * 15)
  const trail = Math.max(0, planeX - 22 * scale - lightX - lightRadius - 16)

  // Pull the landscape forward when the subject is in the sky. A broad
  // skyline or a tall lighthouse needs more breathing room than a village.
  const tall = place === 'harbor' || place === 'windmills' || place === 'skyline'
  const landmarkScale = openSky ? (tall ? 0.68 : 0.82) : 0.48 + variation(71) * 0.1
  const landmarkX = openSky ? (tall ? 509 : 554) : 453 + variation(72) * 31
  const landmarkY = (openSky ? 144 : 135) + variation(73) * 4
  const landmark = `translate(${landmarkX} ${landmarkY}) scale(${landmarkScale}) translate(-642 -146)`
  return {
    region,
    tropical,
    monsoon,
    focusX,
    focusScale,
    recessed,
    lightX,
    lightY,
    lightRadius,
    planeX,
    planeY,
    scale,
    trail,
    landmark,
    openSky,
    field,
    shoreX: 618 + variation(82) * 15,
    shoreY: (field ? 141 : 147) + variation(83) * 5,
    shipX: (place === 'cliffs' ? 601 : 614) + variation(85) * 13,
    shipY: 145 + variation(86) * 5,
  }
}
export type Composition = ReturnType<typeof composition>
