/**
 * Perso (Matthieu) : rond emoji le plus proche d'une couleur de calendrier,
 * affiché devant le nom dans la liste déroulante « Calendar » (une liste
 * native ne peut pas colorer un seul caractère).
 */
export function colorEmoji(hex: string | undefined | null): string {
  const m = /^#?([0-9a-f]{6})/i.exec(hex ?? '')
  if (!m) return '⚪'
  const n = parseInt(m[1], 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  if (s < 0.18) return l > 0.8 ? '⚪' : '⚫'
  if (l < 0.12) return '⚫'
  let h: number
  if (max === r) h = 60 * (((g - b) / d) % 6)
  else if (max === g) h = 60 * ((b - r) / d + 2)
  else h = 60 * ((r - g) / d + 4)
  if (h < 0) h += 360
  if (h < 15 || h >= 335) return '🔴'
  if (h < 45) return l < 0.35 ? '🟤' : '🟠'
  if (h < 70) return '🟡'
  if (h < 170) return '🟢'
  if (h < 255) return '🔵'
  return '🟣'
}
