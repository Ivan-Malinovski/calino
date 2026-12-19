import type { CalendarEvent } from '@/types'

// Specific occasions take priority over generic celebrations, regardless of sync order.
// Only visible appointments supplied by Today are considered. No notes or locations.
const motifs = {
  anniversary:
    /💍|\b(anniversary|anniversario|aniversario|jahrestag|hochzeitstag|jubilaeum|jubilæum|jubileum|anniversaire de mariage)\b|纪念日/,
  birthday:
    /🎂|\b(birthday|bday|geburtstag|geburtstage|fødselsdag|verjaardag|compleanno|cumpleanos|anniversaire)\b|生日/,
  christmas:
    /🎄|\b(christmas|xmas|jul|juleaften|juledag|julefrokost|weihnachten|heiligabend|noel|natale|navidad|kerst|kerstmis)\b|圣诞/,
  hearts:
    /💕|💘|❤️|\b(date night|date with|dinner date|romantic dinner|valentine'?s?( day)?|datenight|date med|date mit|date met|cita romantica|rendez-vous amoureux|appuntamento romantico|wedding|bryllup|hochzeit|mariage|boda|matrimonio|bruiloft)\b|^date$|约会|情人节|婚礼/,
  halloween: /🎃|\bhalloween\b|万圣/,
  easter: /🐣|\b(easter|pasen|pasqua|pascoa|pascua|paques|ostern|paske)\b|复活节/,
  lanterns:
    /🏮|\b(lunar new year|chinese new year|lantern festival|mid-autumn festival)\b|春节|元宵|中秋/,
  lights: /🪔|\b(diwali|deepavali|hanukkah|chanukah|eid|ramadan)\b/,
  fireworks:
    /🎆|🎉|\b(new year|nye|nytar|silvester|neujahr|oud en nieuw|ano nuevo|nouvel an|capodanno|graduation|party)\b|新年|毕业/,
  music:
    /🎵|🎤|\b(concert|koncert|konzert|concerto|concierto|gig|recital|opera|karaoke)\b|音乐会|演唱会/,
  // Keep service codes conservative: arbitrary ticket IDs and years aren't journeys.
  train:
    /🚄|🚅|🚆|🚇|🚂|\b(trains?|railway|railroad|rail|eurostar|amtrak|intercity|nightjet|tog|togrejse|zug|bahnfahrt|trein|tren|treno)\b|\b(ice|ic|ec|tgv|ave|rj|rjx|snalltaget|frecciarossa)[ -]?\d{1,5}\b|火车|高铁|列车/,
  ferry:
    /⛴|🚢|🛳|\b(ferry|cruise|faerge|færge|krydstogt|fahre|fahruberfahrt|kreuzfahrt|croisiere|veerboot|crucero|traghetto|crociera)\b|渡轮|邮轮/,
  road: /🚗|🚙|\b(road[ -]?trip|drive to|car trip|bilferie|biltur|autofahrt|autoreis|viaje en coche|viaggio in auto|trajet en voiture)\b|自驾/,
  travel:
    /✈|🛫|🛬|\b(flights?|flug|flyrejse|airport|flughafen|lufthavn|volo|vuelo|vlucht|aeroport|aeropuerto|aeroporto)\b|\b(sk|dy|d8|ba|lh|kl|af|ay|fi|fr|u2|ew|lx|os|ib|tp|tk|ek|qr|sq|cx|ua|aa|dl|ac|qf|jl|nh|w6)[ -]?\d{1,4}\b|航班|机场/,
  beach: /🏖|\b(vacation|beach|urlaub|ferie|vacances|vacaciones|vakantie|vacanza)\b|度假|海滩/,
  journey: /🧳|\b(travel|trip|journey|rejse|reise|reis|voyage|viaje|viaggio)\b|旅行|出差/,
} as const
export type Motif = keyof typeof motifs
const holidays: Record<string, Motif> = {
  '01-01': 'fireworks',
  '02-14': 'hearts',
  '10-31': 'halloween',
  '12-24': 'christmas',
  '12-25': 'christmas',
  '12-31': 'fireworks',
}

export function occasion(day: string, events: CalendarEvent[]): Motif | undefined {
  const tags = new Set(events.flatMap((e) => e.categories ?? []))
  if (tags.has('anniversary')) return 'anniversary'
  if (tags.has('birthday')) return 'birthday'
  const titles = events.map((e) =>
    [e.title ?? '', ...(e.categories ?? [])].map((text) =>
      text.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    )
  )
  for (const key of Object.keys(motifs) as Motif[]) {
    if (titles.some((parts) => parts.some((part) => motifs[key].test(part)))) return key
  }
  return holidays[day.slice(5)]
}

// Interleave the built scenes with open landscapes both day to day and when shuffling.
export const places = [
  'lake',
  'fuji',
  'harbor',
  'meadow',
  'phangNga',
  'skyline',
  'falls',
  'guilin',
  'windmills',
  'islands',
  'kyoto',
  'village',
  'chiangMai',
  'cliffs',
  'orchard',
  'greatWall',
  'marsh',
  'observatory',
  'miyajima',
  'forest',
  'sailboats',
  'samui',
  'dunes',
  'westLake',
  'fjord',
] as const
export type Place = (typeof places)[number]
export type Region = 'japan' | 'thailand' | 'china' | 'original'
const regions: Partial<Record<Place, Region>> = {
  fuji: 'japan',
  kyoto: 'japan',
  miyajima: 'japan',
  phangNga: 'thailand',
  chiangMai: 'thailand',
  samui: 'thailand',
  guilin: 'china',
  greatWall: 'china',
  westLake: 'china',
}
export function regionOf(place: Place): Region {
  return regions[place] ?? 'original'
}
const seasons = ['winter', 'spring', 'summer', 'autumn'] as const
export function landscape(day: string, alternate = 0, southern = false) {
  const date = new Date(day)
  const season = seasons[Math.floor(((date.getUTCMonth() + 1 + (southern ? 6 : 0)) % 12) / 3)]
  const seed = Math.floor(+date / 86400000) + alternate * 37
  const place = places[((seed % places.length) + places.length) % places.length]
  // Stable on every render and across devices. A different skyline, stars,
  // snow and foliage each day without storing or downloading any pictures.
  const variation = (index: number) => {
    const n = Math.sin(seed * 17.53 + index * 73.91) * 43758.5453
    return n - Math.floor(n)
  }
  return { place, season, variation, region: regionOf(place) }
}
export type Landscape = ReturnType<typeof landscape>
