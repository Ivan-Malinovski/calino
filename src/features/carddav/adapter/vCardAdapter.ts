import type {
  Contact,
  ContactEmail,
  ContactPhone,
  ContactAddress,
  ContactUrl,
  ContactIM,
  ContactLang,
  ContactRelated,
} from '../types'
import { createUuid } from '@/lib/uuid'

// ---------------------------------------------------------------------------
// RFC 6868 caret-encoding
// Per RFC 6868 §2: ^n → newline, ^^ → ^, ^' → "
// Applied to/from parameter values.
// ---------------------------------------------------------------------------

/**
 * Decode RFC 6868 caret-encoded string (for parameter values).
 */
export function decodeCaretEncoding(s: string): string {
  return s.replace(/\^n/gi, '\n').replace(/\^\^/g, '^').replace(/\^'/g, '"')
}

// ---------------------------------------------------------------------------
// Line unfolding / folding
// RFC 6350 §3.2: lines longer than 75 octets should be folded.
// ---------------------------------------------------------------------------

/**
 * Unfold continuation lines (lines starting with space or tab).
 * Lenient: handles CRLF/LF, and catches common folded patterns.
 */
function unfoldVCard(vCard: string): string[] {
  const lines: string[] = []
  for (const line of vCard.split(/\r?\n/)) {
    const prev = lines[lines.length - 1]
    // vCard 2.1 quoted-printable values wrap with a soft line break: `=` at the end of the line.
    if (
      prev?.endsWith('=') &&
      /ENCODING=QUOTED-PRINTABLE/i.test(prev.split(':')[0]) &&
      !/^END:VCARD/i.test(line)
    ) {
      lines[lines.length - 1] = prev.slice(0, -1) + line
    } else if (prev !== undefined && /^[ \t]/.test(line)) {
      lines[lines.length - 1] = prev + line.slice(1)
    } else {
      lines.push(line)
    }
  }
  return lines
}

/**
 * Fold a line at 75 UTF-8 octets, continuation lines start with a space.
 */
function foldLine(line: string): string {
  const maxBytes = 75
  const bytes = new TextEncoder().encode(line)
  if (bytes.length <= maxBytes) return line

  const parts: string[] = []
  let i = 0
  while (i < bytes.length) {
    if (i > 0) {
      // Need to break at or before byte 75
      let breakAt = i + maxBytes
      if (breakAt > bytes.length) breakAt = bytes.length

      // If we can't fit, back up to a character boundary
      while (breakAt > i && (bytes[breakAt - 1] & 0x80) !== 0 && (bytes[breakAt] & 0xc0) === 0x80) {
        breakAt--
      }
      if (breakAt === i) breakAt = Math.min(i + maxBytes, bytes.length) // fallback

      parts.push(' ' + new TextDecoder().decode(bytes.subarray(i, breakAt)))
      i = breakAt
    } else {
      // First line: no leading space, but same byte limit
      let breakAt = maxBytes
      if (breakAt > bytes.length) breakAt = bytes.length
      while (breakAt < bytes.length && (bytes[breakAt] & 0xc0) === 0x80) {
        breakAt-- // back up to valid UTF-8 start
      }
      if (breakAt === 0) breakAt = Math.min(maxBytes, bytes.length)

      parts.push(new TextDecoder().decode(bytes.subarray(i, breakAt)))
      i = breakAt
    }
  }
  return parts.join('\r\n')
}

// ---------------------------------------------------------------------------
// Value escaping / unescaping (RFC 6350 §3.4)
// ---------------------------------------------------------------------------

/**
 * Escape special characters in a vCard property value.
 * Applied to NOTE, and any other free-text values.
 */
function escapeVCardValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')
}

/**
 * Unescape a vCard property value (reverse of escapeVCardValue).
 * Applied to all parsed property values that may contain escapes.
 *
 * One pass, so an escaped backslash is never read as the start of another
 * escape: `C:\\new` reads as `C:\new`, not as `C:\` + newline + `ew`.
 */
function unescapeVCardValue(value: string): string {
  return value.replace(/\\([\\;,:nN])/g, (_, char: string) =>
    char === 'n' || char === 'N' ? '\n' : char
  )
}

/**
 * Split a structured (`;`) or list (`,`) value on its delimiter, skipping the
 * escaped ones: `Dupont\;Jr;Jean` is two components, not three. The parts
 * are still escaped; unescape each one.
 */
function splitVCardValue(value: string, delimiter: ';' | ','): string[] {
  const parts: string[] = []
  let start = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\\') i++
    else if (value[i] === delimiter) {
      parts.push(value.slice(start, i))
      start = i + 1
    }
  }
  parts.push(value.slice(start))
  return parts
}

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

/**
 * Parse a single vCard line with property params.
 * e.g. 'EMAIL;TYPE=HOME:john@example.com' → { params: 'TYPE=HOME', value: 'john@example.com' }
 */
function parseRawLineWithParams(
  line: string,
  property: string
): { value: string; params: string } | null {
  const lineUpper = line.toUpperCase()
  const prefixWithSemicolon = (property + ';').toUpperCase()
  const prefixWithColon = (property + ':').toUpperCase()

  if (lineUpper.startsWith(prefixWithSemicolon)) {
    const rest = line.substring(property.length + 1)
    const colonIndex = rest.indexOf(':')
    if (colonIndex >= 0) {
      return { params: rest.substring(0, colonIndex), value: rest.substring(colonIndex + 1) }
    }
  } else if (lineUpper.startsWith(prefixWithColon)) {
    return {
      params: '',
      value: line.substring(property.length + 1),
    }
  }
  return null
}

/** Decode a vCard 2.1 `ENCODING=QUOTED-PRINTABLE` value (`=XX` bytes in CHARSET, UTF-8 by default). */
function decodeQuotedPrintable(value: string, charset = 'utf-8'): string {
  const bytes: number[] = []
  for (let i = 0; i < value.length; i++) {
    const hex = value.substring(i + 1, i + 3)
    if (value[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(parseInt(hex, 16))
      i += 2
    } else {
      bytes.push(...new TextEncoder().encode(value[i]))
    }
  }
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(charset)
  } catch {
    decoder = new TextDecoder()
  }
  return decoder.decode(new Uint8Array(bytes)).replace(/\r\n/g, '\n')
}

function decodePropertyValue(value: string, params: string): string {
  return /(?:^|;)ENCODING=QUOTED-PRINTABLE(?:;|$)/i.test(params)
    ? decodeQuotedPrintable(value, params.match(/(?:^|;)CHARSET=([^;]+)/i)?.[1])
    : value
}

function parseLineWithParams(
  line: string,
  property: string
): { params: string; value: string } | null {
  const parsed = parseRawLineWithParams(line, property)
  return parsed && { ...parsed, value: decodePropertyValue(parsed.value, parsed.params) }
}

function findProperty(lines: string[], property: string): { params: string; value: string } | null {
  for (const line of lines) {
    const parsed = parseRawLineWithParams(line, property)
    if (parsed) return parsed
  }
  return null
}

function extractProperty(lines: string[], property: string): string | null {
  const parsed = findProperty(lines, property)
  return parsed && decodePropertyValue(parsed.value, parsed.params)
}

function decodePropertyParts(
  { value, params }: { params: string; value: string },
  delimiter: ';' | ','
): string[] {
  // Encoded separators belong to the value, not the vCard structure.
  return splitVCardValue(value, delimiter).map((part) => decodePropertyValue(part, params))
}

// ---------------------------------------------------------------------------
// itemN. grouped property support (Apple Address Book format)
// ---------------------------------------------------------------------------

/** Apple AB tokens that map to standard type values */
const APPLE_LABEL_MAP: Record<string, string> = {
  '_$!<Mobile>!$_': 'cell',
  '_$!<HomePage>!$_': 'other',
  '_$!<Main>!$_': 'pref',
  '_$!<Work>!$_': 'work',
  '_$!<Home>!$_': 'home',
  '_$!<WorkFAX>!$_': 'fax',
  '_$!<Other>!$_': 'other',
}

/**
 * Process itemN. grouped properties (Apple Address Book format).
 * Scans for itemN.X-ABLabel lines and applies their values as type overrides
 * on the matching itemN.TEL/EMAIL/URL/ADR line.
 * The label line is preserved in opaqueLines; the data line is read into its field.
 *
 * Returns a map of itemId → type string to apply.
 */
function processItemNGroups(
  lines: string[]
): Map<string, { dataLine: string; labelValue: string }> {
  const result = new Map<string, { dataLine: string; labelValue: string }>()
  const labelRegex = /^ITEM(\d+)\.X-ABLABEL[;:]/i
  const dataPropRegex = /^ITEM(\d+)\.(TEL|EMAIL|URL|ADR)/i

  // Build index of label lines
  const labelLines = new Map<string, string>() // itemId → raw label line
  for (const line of lines) {
    const match = line.match(labelRegex)
    if (match) {
      const itemId = match[1]
      const parsed = parseLineWithParams(line, `ITEM${itemId}.X-ABLABEL`)
      if (parsed) {
        const rawValue = decodeCaretEncoding(parsed.value)
        labelLines.set(itemId, rawValue)
      }
    }
  }

  // Match data lines to their labels
  for (const line of lines) {
    const match = line.match(dataPropRegex)
    if (match) {
      const itemId = match[1]
      const labelValue = labelLines.get(itemId)
      if (labelValue !== undefined) {
        result.set(itemId, { dataLine: line, labelValue })
      }
    }
  }

  return result
}

/** `item2.ADR;...` → `ADR;...` for the grouped properties the extractors read. */
function withoutItemGroup(line: string): string {
  return /^ITEM\d+\.(TEL|EMAIL|URL|ADR)[;:]/i.test(line) ? line.replace(/^ITEM\d+\./i, '') : line
}

function vCardGroupPrefix(group?: string): string {
  return group && /^ITEM\d+$/i.test(group) ? `${group}.` : ''
}

/**
 * Apply Apple AB label token to a type string.
 */
function applyAppleLabel(type: string, labelValue: string): string {
  const mapped = APPLE_LABEL_MAP[labelValue]
  if (mapped) return mapped

  // Fallback: if label is a known string, use it
  const lower = labelValue.toLowerCase()
  if (lower.includes('mobile') || lower.includes('cell')) return 'cell'
  if (lower.includes('home')) return 'home'
  if (lower.includes('work')) return 'work'
  if (lower.includes('fax')) return 'fax'
  if (lower.includes('main') || lower.includes('primary')) return 'pref'
  return type
}

// ---------------------------------------------------------------------------
// Field extractors
// ---------------------------------------------------------------------------

function extractEmails(
  lines: string[],
  itemNMap: Map<string, { dataLine: string; labelValue: string }>
): ContactEmail[] {
  const emails: ContactEmail[] = []
  const usedItemNs = new Set<string>()

  for (const rawLine of lines) {
    const line = withoutItemGroup(rawLine)
    if (!line.toUpperCase().startsWith('EMAIL')) continue

    const result = parseLineWithParams(line, 'EMAIL')
    if (!result) continue

    let type = parseTypeParam(result.params)
    const isPrimary =
      result.params.toUpperCase().includes('PREF') || result.params.includes('TYPE=pref')

    // Check for itemN group with Apple label
    const itemNMatch = rawLine.match(/^ITEM(\d+)\./i)
    if (itemNMatch) {
      const itemId = itemNMatch[1]
      const groupInfo = itemNMap.get(itemId)
      if (groupInfo && !usedItemNs.has(itemId)) {
        type = applyAppleLabel(type, groupInfo.labelValue) as typeof type
        usedItemNs.add(itemId)
      }
    }

    emails.push({
      ...(itemNMatch && { vCardGroup: itemNMatch[0].slice(0, -1) }),
      value: unescapeVCardValue(result.value),
      type,
      isPrimary,
    })
  }

  // Mark first as primary if none marked
  if (emails.length > 0 && !emails.some((e) => e.isPrimary)) {
    emails[0].isPrimary = true
  }

  return emails
}

function extractPhones(
  lines: string[],
  itemNMap: Map<string, { dataLine: string; labelValue: string }>
): ContactPhone[] {
  const phones: ContactPhone[] = []
  const usedItemNs = new Set<string>()

  for (const rawLine of lines) {
    const line = withoutItemGroup(rawLine)
    if (!line.toUpperCase().startsWith('TEL')) continue

    const result = parseLineWithParams(line, 'TEL')
    if (!result) continue

    let type = parsePhoneTypeParam(result.params)
    const isPrimary =
      result.params.toUpperCase().includes('PREF') || result.params.includes('TYPE=pref')

    // Check for itemN group with Apple label
    const itemNMatch = rawLine.match(/^ITEM(\d+)\./i)
    if (itemNMatch) {
      const itemId = itemNMatch[1]
      const groupInfo = itemNMap.get(itemId)
      if (groupInfo && !usedItemNs.has(itemId)) {
        type = applyAppleLabel(type, groupInfo.labelValue) as typeof type
        usedItemNs.add(itemId)
      }
    }

    phones.push({
      ...(itemNMatch && { vCardGroup: itemNMatch[0].slice(0, -1) }),
      value: unescapeVCardValue(result.value),
      type,
      isPrimary,
    })
  }

  // Mark first as primary if none marked
  if (phones.length > 0 && !phones.some((p) => p.isPrimary)) {
    phones[0].isPrimary = true
  }

  return phones
}

function extractAddresses(
  lines: string[],
  itemNMap: Map<string, { dataLine: string; labelValue: string }>
): ContactAddress[] {
  const addresses: ContactAddress[] = []
  const usedItemNs = new Set<string>()

  for (const rawLine of lines) {
    const line = withoutItemGroup(rawLine)
    if (!line.toUpperCase().startsWith('ADR')) continue

    const result = parseRawLineWithParams(line, 'ADR')
    if (!result) continue

    let type = parseTypeParam(result.params)
    const isPrimary =
      result.params.toUpperCase().includes('PREF') || result.params.includes('TYPE=pref')

    // Check for itemN group with Apple label
    const itemNMatch = rawLine.match(/^ITEM(\d+)\./i)
    if (itemNMatch) {
      const itemId = itemNMatch[1]
      const groupInfo = itemNMap.get(itemId)
      if (groupInfo && !usedItemNs.has(itemId)) {
        type = applyAppleLabel(type, groupInfo.labelValue) as typeof type
        usedItemNs.add(itemId)
      }
    }

    const parts = decodePropertyParts(result, ';')

    addresses.push({
      ...(itemNMatch && { vCardGroup: itemNMatch[0].slice(0, -1) }),
      type,
      isPrimary,
      poBox: unescapeVCardValue(parts[0] || ''),
      extended: unescapeVCardValue(parts[1] || ''),
      street: unescapeVCardValue(parts[2] || ''),
      city: unescapeVCardValue(parts[3] || ''),
      region: unescapeVCardValue(parts[4] || ''),
      postalCode: unescapeVCardValue(parts[5] || ''),
      country: unescapeVCardValue(parts[6] || ''),
    })
  }

  // Mark first as primary if none marked
  if (addresses.length > 0 && !addresses.some((a) => a.isPrimary)) {
    addresses[0].isPrimary = true
  }

  return addresses
}

function extractUrls(
  lines: string[],
  itemNMap: Map<string, { dataLine: string; labelValue: string }>
): ContactUrl[] {
  const urls: ContactUrl[] = []
  const usedItemNs = new Set<string>()

  for (const rawLine of lines) {
    const line = withoutItemGroup(rawLine)
    if (!line.toUpperCase().startsWith('URL')) continue

    const result = parseLineWithParams(line, 'URL')
    if (!result) continue

    let type = parseTypeParam(result.params)
    const isPrimary =
      result.params.toUpperCase().includes('PREF') || result.params.includes('TYPE=pref')

    // Check for itemN group with Apple label
    const itemNMatch = rawLine.match(/^ITEM(\d+)\./i)
    if (itemNMatch) {
      const itemId = itemNMatch[1]
      const groupInfo = itemNMap.get(itemId)
      if (groupInfo && !usedItemNs.has(itemId)) {
        type = applyAppleLabel(type, groupInfo.labelValue) as typeof type
        usedItemNs.add(itemId)
      }
    }

    urls.push({
      ...(itemNMatch && { vCardGroup: itemNMatch[0].slice(0, -1) }),
      value: unescapeVCardValue(result.value),
      type,
      isPrimary,
    })
  }

  // Mark first as primary if none marked
  if (urls.length > 0 && !urls.some((u) => u.isPrimary)) {
    urls[0].isPrimary = true
  }

  return urls
}

function extractIMs(lines: string[]): ContactIM[] {
  const ims: ContactIM[] = []

  for (const line of lines) {
    if (!line.toUpperCase().startsWith('IMPP')) continue

    const result = parseLineWithParams(line, 'IMPP')
    if (!result) continue

    const type = parseTypeParam(result.params)
    const protocol = parseIMProtocol(result.params)
    const isPrimary =
      result.params.toUpperCase().includes('PREF') || result.params.includes('TYPE=pref')

    ims.push({
      value: unescapeVCardValue(result.value),
      type,
      protocol,
      isPrimary,
    })
  }

  // Mark first as primary if none marked
  if (ims.length > 0 && !ims.some((i) => i.isPrimary)) {
    ims[0].isPrimary = true
  }

  return ims
}

function extractPhoto(lines: string[]): string | null {
  for (const line of lines) {
    if (!line.toUpperCase().startsWith('PHOTO')) continue

    // Handle inline base64
    if (line.toUpperCase().includes('ENCODING=B')) {
      const colonIndex = line.lastIndexOf(':')
      if (colonIndex >= 0) {
        const base64 = line.substring(colonIndex + 1)
        return `data:image/jpeg;base64,${base64}`
      }
    }

    // Handle URI
    if (line.toUpperCase().includes('VALUE=URI')) {
      const colonIndex = line.indexOf(':')
      if (colonIndex >= 0) {
        return line.substring(colonIndex + 1)
      }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// New vCard property extractors (XML, LANG, RELATED, MEMBER)
// ---------------------------------------------------------------------------

function extractXmlData(lines: string[]): string | null {
  for (const line of lines) {
    if (!line.toUpperCase().startsWith('XML')) continue
    const colonIndex = line.indexOf(':')
    if (colonIndex >= 0) {
      return line.substring(colonIndex + 1)
    }
  }
  return null
}

function extractLangs(lines: string[]): ContactLang[] {
  const langs: ContactLang[] = []
  for (const line of lines) {
    if (!line.toUpperCase().startsWith('LANG')) continue
    const parsed = parseLineWithParams(line, 'LANG')
    if (!parsed) continue
    const type = parseTypeParam(parsed.params)
    const isPrimary = parsed.params.toUpperCase().includes('PREF')
    langs.push({
      value: unescapeVCardValue(parsed.value),
      type,
      isPrimary,
    })
  }
  if (langs.length > 0 && !langs.some((l) => l.isPrimary)) {
    langs[0].isPrimary = true
  }
  return langs
}

function parseRelatedType(params: string): ContactRelated['type'] {
  const upper = params.toUpperCase()
  if (upper.includes('FRIEND')) return 'friend'
  if (upper.includes('CO-WORKER') || upper.includes('COWORKER')) return 'co-worker'
  if (upper.includes('FAMILY')) return 'family'
  if (upper.includes('CHILD')) return 'child'
  if (upper.includes('SPOUSE')) return 'spouse'
  if (upper.includes('AGENT')) return 'agent'
  if (upper.includes('EMERGENCY')) return 'emergency'
  return 'other'
}

function extractRelated(lines: string[]): ContactRelated[] {
  const related: ContactRelated[] = []
  for (const line of lines) {
    if (!line.toUpperCase().startsWith('RELATED')) continue
    const parsed = parseLineWithParams(line, 'RELATED')
    if (!parsed) continue
    const type = parseRelatedType(parsed.params)
    const isPrimary = parsed.params.toUpperCase().includes('PREF')
    related.push({
      value: unescapeVCardValue(parsed.value),
      type,
      isPrimary,
    })
  }
  if (related.length > 0 && !related.some((r) => r.isPrimary)) {
    related[0].isPrimary = true
  }
  return related
}

function extractMemberUids(lines: string[]): string[] {
  const members: string[] = []
  for (const line of lines) {
    if (!line.toUpperCase().startsWith('MEMBER')) continue
    const parsed = parseLineWithParams(line, 'MEMBER')
    if (parsed) {
      members.push(unescapeVCardValue(parsed.value))
    }
  }
  return members
}

// ---------------------------------------------------------------------------
// Parameter parsers
// ---------------------------------------------------------------------------

function parseTypeParam(params: string): 'home' | 'work' | 'other' | 'pref' {
  const upper = params.toUpperCase()
  if (upper.includes('WORK')) return 'work'
  if (upper.includes('HOME')) return 'home'
  if (upper.includes('PREF')) return 'pref'
  return 'other'
}

function parsePhoneTypeParam(params: string): 'home' | 'work' | 'cell' | 'fax' | 'other' | 'pref' {
  const upper = params.toUpperCase()
  if (upper.includes('WORK')) return 'work'
  if (upper.includes('HOME')) return 'home'
  if (upper.includes('CELL') || upper.includes('MOBILE')) return 'cell'
  if (upper.includes('FAX')) return 'fax'
  if (upper.includes('PREF')) return 'pref'
  return 'other'
}

function parseIMProtocol(params: string): ContactIM['protocol'] {
  const upper = params.toUpperCase()
  if (upper.includes('AIM')) return 'aim'
  if (upper.includes('EMAIL')) return 'email'
  if (upper.includes('FACEBOOK')) return 'facebook'
  if (upper.includes('GOOGLE')) return 'google'
  if (upper.includes('IRC')) return 'irc'
  if (upper.includes('MSN')) return 'msn'
  if (upper.includes('QQ')) return 'qq'
  if (upper.includes('SKYPE')) return 'skype'
  if (upper.includes('TWITTER')) return 'twitter'
  if (upper.includes('XMPP') || upper.includes('JABBER')) return 'xmpp'
  return 'other'
}

function parseVCardDate(dateStr: string | null): string | null {
  if (!dateStr) return null

  // RFC 6350 reduced-accuracy dates (unknown year).
  const yearless = /^--(\d{2})-?(\d{2})$/.exec(dateStr)
  if (yearless) return `--${yearless[1]}-${yearless[2]}`

  // Month only, with or without a year. These read and write unchanged.
  if (/^(--|\d{4}-)\d{2}$/.test(dateStr)) return dateStr

  // Handle YYYYMMDD format
  if (/^\d{8}$/.test(dateStr)) {
    const year = dateStr.substring(0, 4)
    const month = dateStr.substring(4, 6)
    const day = dateStr.substring(6, 8)
    return `${year}-${month}-${day}`
  }

  // Handle YYYY-MM-DD format
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return dateStr
  }

  // Handle DD MM YYYY format (vCard 3.0)
  if (/^\d{2} \d{2} \d{4}$/.test(dateStr)) {
    const [day, month, year] = dateStr.split(' ')
    return `${year}-${month}-${day}`
  }

  // Handle date-time formats
  if (dateStr.includes('T')) {
    return dateStr.split('T')[0]
  }

  return null
}

/**
 * Apple writes a date with no known year as a placeholder year (1604) marked
 * with `X-APPLE-OMIT-YEAR`. Returns that year, if the property carries it.
 */
function appleOmittedYear(vcard: string, property: 'BDAY' | 'ANNIVERSARY'): string | null {
  const pattern = `^(?:[\\w-]+\\.)?${property};[^:\r\n]*X-APPLE-OMIT-YEAR=(\\d{4})`
  return new RegExp(pattern, 'im').exec(vcard)?.[1] ?? null
}

function parseContactDateProperty(
  vcard: string,
  lines: string[],
  property: 'BDAY' | 'ANNIVERSARY'
): string | null {
  const date = parseVCardDate(extractProperty(lines, property))
  const omitted = appleOmittedYear(vcard, property)
  return omitted && date?.startsWith(`${omitted}-`) ? `--${date.slice(5)}` : date
}

/** One BDAY/ANNIVERSARY line, keeping Apple's form if the card arrived in it. */
function contactDateLine(
  property: 'BDAY' | 'ANNIVERSARY',
  date: string,
  rawVCard: string | undefined
): string | null {
  const omitted = rawVCard ? appleOmittedYear(rawVCard, property) : null
  if (omitted && /^--\d{2}-\d{2}$/.test(date)) {
    return `${property};X-APPLE-OMIT-YEAR=${omitted}:${omitted}-${date.slice(2)}`
  }
  const value = formatVCardDate(date)
  return value && `${property}:${value}`
}

function formatVCardDate(dateStr: string): string | null {
  if (!dateStr) return null

  // Preserve the omitted year when writing reduced-accuracy dates.
  if (/^--\d{2}-\d{2}$/.test(dateStr)) return dateStr.replace(/-(?=\d{2}$)/, '')

  // Convert YYYY-MM-DD to YYYYMMDD
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return dateStr.replace(/-/g, '')
  }

  // Handle full ISO 8601 timestamp: extract YYYYMMDDTHHMMSSZ
  // e.g. "2026-06-23T06:33:24.983Z" → "20260623T063324Z"
  const isoMatch = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/)
  if (isoMatch) {
    return `${isoMatch[1]}${isoMatch[2]}${isoMatch[3]}T${isoMatch[4]}${isoMatch[5]}${isoMatch[6]}Z`
  }

  return dateStr
}

// ---------------------------------------------------------------------------
// Serialization helpers
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Main parser
// ---------------------------------------------------------------------------

/**
 * Parse a vCard string into a Contact object.
 * Supports vCard 3.0 and 4.0.
 *
 * Unknown / opaque lines are preserved in `opaqueLines` for round-trip fidelity.
 * itemN. grouped properties (Apple Address Book format) are parsed and their
 * label values applied to the corresponding fields; the label lines are
 * preserved in opaqueLines.
 *
 * RFC 6868 caret-encoding is decoded in parameter values.
 * RFC 6350 §3.4 escapes are reversed in all property values.
 */
export function parseVCard(
  vCardString: string,
  addressBookId: string,
  accountId: string
): Contact | null {
  const lines = unfoldVCard(vCardString)

  // Process itemN. grouped properties before the opaque pass
  const itemNMap = processItemNGroups(lines)

  // Collect opaque (unknown) lines
  const knownPrefixes = [
    'BEGIN',
    'END',
    'VERSION',
    'FN',
    'N',
    'UID',
    'URL',
    'ORG',
    'TITLE',
    'ROLE',
    'EMAIL',
    'TEL',
    'ADR',
    'IMPP',
    'BDAY',
    'ANNIVERSARY',
    'GENDER',
    'NOTE',
    'CATEGORIES',
    'PHOTO',
    'CREATED',
    'REV',
    'PRODID',
    'XML',
    'LANG',
    'RELATED',
    'MEMBER',
  ]
  const opaqueLines: string[] = []

  for (const line of lines) {
    const upper = withoutItemGroup(line).toUpperCase().split(':')[0].split(';')[0]
    const isKnown = knownPrefixes.some((p) => upper.startsWith(p))
    if (!isKnown && line.trim() !== '') {
      opaqueLines.push(line)
    }
  }

  // Extract basic properties
  const fn = unescapeVCardValue(extractProperty(lines, 'FN') || '')
  const n = findProperty(lines, 'N')
  const nParts = n ? decodePropertyParts(n, ';') : []

  const uid = extractProperty(lines, 'UID') || createUuid()
  // NB: `Contact.url` is the CardDAV *resource href*, not the contact's website — the
  // website lives in `contact.urls`. Only the client knows the href, so it fills this in
  // after parsing. Deriving it from the vCard's URL property left every contact without a
  // website with an empty href (so deletes were silently skipped and the contact came back
  // on the next fetch), and pointed the rest at the person's homepage.
  const url = ''

  // Parse structured name
  const familyName = unescapeVCardValue(nParts[0] || '')
  const givenName = unescapeVCardValue(nParts[1] || '')
  const additionalNames = unescapeVCardValue(nParts[2] || '')
  const prefixes = unescapeVCardValue(nParts[3] || '')
  const suffixes = unescapeVCardValue(nParts[4] || '')

  // Parse organization
  const org = findProperty(lines, 'ORG')
  const orgParts = org ? decodePropertyParts(org, ';') : []
  const organization = unescapeVCardValue(orgParts[0] || '')
  const department = unescapeVCardValue(orgParts[1] || '')

  // Parse title and role
  const title = unescapeVCardValue(extractProperty(lines, 'TITLE') || '')
  const role = unescapeVCardValue(extractProperty(lines, 'ROLE') || '')

  // Parse emails
  const emails = extractEmails(lines, itemNMap)

  // Parse phones
  const phones = extractPhones(lines, itemNMap)

  // Parse addresses
  const addresses = extractAddresses(lines, itemNMap)

  // Parse URLs
  const urls = extractUrls(lines, itemNMap)

  // Parse IMs
  const ims = extractIMs(lines)

  // Parse dates
  const birthday = parseContactDateProperty(vCardString, lines, 'BDAY')
  const anniversary = parseContactDateProperty(vCardString, lines, 'ANNIVERSARY')

  // Parse gender
  const gender = extractProperty(lines, 'GENDER') || ''

  // Parse nickname
  const nickname = unescapeVCardValue(extractProperty(lines, 'NICKNAME') || '')

  // Parse note
  const note = unescapeVCardValue(extractProperty(lines, 'NOTE') || '')

  // Parse categories
  const categoriesStr = findProperty(lines, 'CATEGORIES')
  const categories = (categoriesStr ? decodePropertyParts(categoriesStr, ',') : [])
    .map((c) => unescapeVCardValue(c.trim()))
    .filter(Boolean)

  // Parse photo
  const photo = extractPhoto(lines)

  // Parse XML data
  const xmlData = extractXmlData(lines)

  // Parse languages
  const langs = extractLangs(lines)

  // Parse related contacts
  const related = extractRelated(lines)

  // Parse member UIDs (groups)
  const memberUids = extractMemberUids(lines)
  const isGroup = memberUids.length > 0

  // Parse timestamps
  const created = extractProperty(lines, 'CREATED') || new Date().toISOString()
  const lastModified = extractProperty(lines, 'REV') || new Date().toISOString()

  // Derive fallback display name from N or ORG, only fall back to 'Unknown' if both empty
  let displayName = fn
  if (!displayName) {
    const derivedFromN = `${givenName} ${familyName}`.trim()
    if (derivedFromN) {
      displayName = derivedFromN
    } else if (organization) {
      displayName = organization
    } else {
      displayName = 'Unknown'
    }
  }

  return {
    id: uid,
    addressBookId,
    accountId,
    url,
    familyName,
    givenName,
    additionalNames,
    prefixes,
    suffixes,
    displayName,
    organization,
    department,
    title,
    role,
    emails,
    phones,
    addresses,
    urls,
    ims,
    birthday,
    anniversary,
    gender,
    nickname,
    note,
    categories,
    photo,
    rawVCard: vCardString,
    createdAt: created,
    lastModified,
    opaqueLines,
    isGroup,
    memberUids,
    langs,
    related,
    xmlData,
  }
}

// ---------------------------------------------------------------------------
// Main serializer
// ---------------------------------------------------------------------------

const CALINO_PRODID = '-//Calino//Calino 0.15//EN'

/**
 * Derive a non-empty display name for a contact.
 *
 * FN is mandatory in both vCard 3.0 (RFC 2426 §3.1.1) and 4.0 (RFC 6350 §6.2.1), and
 * strict servers (Radicale) reject a card without it with 400 Bad Request. Contacts can
 * legitimately reach us with an empty `displayName` — e.g. the user filled in only a
 * first name — so fall back through the other identifying fields.
 */
export function deriveDisplayName(contact: Partial<Contact>): string {
  const displayName = contact.displayName?.trim()
  if (displayName) return displayName

  const fullName = [contact.givenName, contact.familyName]
    .map((p) => p?.trim())
    .filter(Boolean)
    .join(' ')
  if (fullName) return fullName

  const organization = contact.organization?.trim()
  if (organization) return organization

  const email = contact.emails?.find((e) => e.value.trim())?.value.trim()
  if (email) return email

  const phone = contact.phones?.find((p) => p.value.trim())?.value.trim()
  if (phone) return phone

  return 'Unnamed'
}

/**
 * Serialize a Contact object into a vCard string.
 *
 * @param contact     - The contact to serialize
 * @param targetVersion - Target vCard version: '3.0' or '4.0' (default '4.0')
 *
 * When `targetVersion` is '3.0':
 * - VERSION:3.0 is emitted instead of 4.0
 * - PHOTO uses ENCODING=b;TYPE=JPEG: (inline base64)
 * - TYPE=pref is used instead of PREF=1
 * - TYPE values are comma-joined (e.g. TYPE=HOME,VOICE)
 *
 * `contact.opaqueLines` is emitted verbatim before END:VCARD.
 * If opaqueLines contains a non-Calino PRODID, it is preserved.
 * REV is always set to current UTC timestamp.
 * PRODID is set to Calino's unless the original was a non-Calino PRODID in opaqueLines.
 */
export function contactToVCard(contact: Contact, targetVersion: '3.0' | '4.0' = '4.0'): string {
  const lines: string[] = []

  lines.push('BEGIN:VCARD')
  lines.push(`VERSION:${targetVersion}`)

  // UID
  lines.push(`UID:${contact.id}`)

  // Structured name
  const n = [
    contact.familyName,
    contact.givenName,
    contact.additionalNames,
    contact.prefixes,
    contact.suffixes,
  ]
    .map((v) => escapeVCardValue(v))
    .join(';')
  lines.push(`N:${n}`)

  // Display name — FN is mandatory, never omit it (see deriveDisplayName)
  lines.push(`FN:${escapeVCardValue(deriveDisplayName(contact))}`)

  // Organization
  if (contact.organization || contact.department) {
    lines.push(
      `ORG:${escapeVCardValue(contact.organization)};${escapeVCardValue(contact.department)}`
    )
  }

  // Title and role
  if (contact.title) {
    lines.push(`TITLE:${escapeVCardValue(contact.title)}`)
  }
  if (contact.role) {
    lines.push(`ROLE:${escapeVCardValue(contact.role)}`)
  }

  // Emails
  for (const email of contact.emails) {
    const params = buildTypeParamsV(targetVersion, email.type, email.isPrimary)
    lines.push(
      `${vCardGroupPrefix(email.vCardGroup)}EMAIL${params}:${escapeVCardValue(email.value)}`
    )
  }

  // Phones
  for (const phone of contact.phones) {
    const params = buildTypeParamsV(targetVersion, phone.type, phone.isPrimary)
    lines.push(`${vCardGroupPrefix(phone.vCardGroup)}TEL${params}:${escapeVCardValue(phone.value)}`)
  }

  // Addresses
  for (const addr of contact.addresses) {
    const params = buildTypeParamsV(targetVersion, addr.type, addr.isPrimary)
    const value = [
      escapeVCardValue(addr.poBox),
      escapeVCardValue(addr.extended),
      escapeVCardValue(addr.street),
      escapeVCardValue(addr.city),
      escapeVCardValue(addr.region),
      escapeVCardValue(addr.postalCode),
      escapeVCardValue(addr.country),
    ].join(';')
    lines.push(`${vCardGroupPrefix(addr.vCardGroup)}ADR${params}:${value}`)
  }

  // URLs
  for (const url of contact.urls) {
    const params = buildTypeParamsV(targetVersion, url.type, url.isPrimary)
    lines.push(`${vCardGroupPrefix(url.vCardGroup)}URL${params}:${escapeVCardValue(url.value)}`)
  }

  // IMs
  for (const im of contact.ims) {
    const params = buildIMParamsV(targetVersion, im.type, im.protocol, im.isPrimary)
    lines.push(`IMPP${params}:${escapeVCardValue(im.value)}`)
  }

  // Birthday
  if (contact.birthday) {
    const line = contactDateLine('BDAY', contact.birthday, contact.rawVCard)
    if (line) lines.push(line)
  }

  // Anniversary
  if (contact.anniversary) {
    const line = contactDateLine('ANNIVERSARY', contact.anniversary, contact.rawVCard)
    if (line) lines.push(line)
  }

  // Gender
  if (contact.gender) {
    lines.push(`GENDER:${contact.gender}`)
  }

  // Nickname
  if (contact.nickname) {
    lines.push(`NICKNAME:${escapeVCardValue(contact.nickname)}`)
  }

  // Note
  if (contact.note) {
    lines.push(`NOTE:${escapeVCardValue(contact.note)}`)
  }

  // Categories
  if (contact.categories.length > 0) {
    lines.push(`CATEGORIES:${contact.categories.map((c) => escapeVCardValue(c)).join(',')}`)
  }

  // Languages
  if (contact.langs && contact.langs.length > 0) {
    for (const lang of contact.langs) {
      const params = buildTypeParamsV(targetVersion, lang.type, lang.isPrimary)
      lines.push(`LANG${params}:${escapeVCardValue(lang.value)}`)
    }
  }

  // Related contacts
  if (contact.related && contact.related.length > 0) {
    for (const rel of contact.related) {
      const params = buildRelatedParamsV(targetVersion, rel.type, rel.isPrimary)
      lines.push(`RELATED${params}:${escapeVCardValue(rel.value)}`)
    }
  }

  // XML data
  if (contact.xmlData) {
    lines.push(`XML:${contact.xmlData}`)
  }

  // Member UIDs (groups)
  if (contact.memberUids && contact.memberUids.length > 0) {
    for (const uid of contact.memberUids) {
      lines.push(`MEMBER:${uid}`)
    }
  }

  // Photo
  if (contact.photo) {
    if (contact.photo.startsWith('data:')) {
      const base64 = contact.photo.split(',')[1]
      if (base64) {
        if (targetVersion === '3.0') {
          lines.push('PHOTO;ENCODING=b;TYPE=JPEG:' + base64)
        } else {
          lines.push('PHOTO;ENCODING=b;TYPE=JPEG:' + base64)
        }
      }
    } else if (contact.photo.startsWith('http')) {
      lines.push(`PHOTO;VALUE=URI:${contact.photo}`)
    }
  }

  // Timestamps
  lines.push(`CREATED:${contact.createdAt}`)

  // REV: always current UTC
  const now = new Date()
  const revDate = formatVCardDate(now.toISOString()) || ''
  lines.push(`REV:${revDate}`)

  // PRODID: preserve original non-Calino PRODID from opaqueLines
  const opaque = contact.opaqueLines ?? []
  const hasOtherProdid = opaque.some((l) => {
    const upper = l.toUpperCase()
    return upper.startsWith('PRODID:') && !l.includes(CALINO_PRODID)
  })
  if (hasOtherProdid) {
    // Preserve the non-Calino PRODID — don't write our own
  } else {
    lines.push(`PRODID:${CALINO_PRODID}`)
  }

  // Emit opaque lines verbatim before END
  for (const opaqueLine of opaque) {
    lines.push(opaqueLine)
  }

  lines.push('END:VCARD')

  // Fold every line
  return lines.map((l) => foldLine(l)).join('\r\n')
}

// ---------------------------------------------------------------------------
// Version-aware type param builders
// ---------------------------------------------------------------------------

function buildTypeParamsV(version: '3.0' | '4.0', type: string, isPrimary: boolean): string {
  const parts: string[] = []

  if (version === '3.0') {
    // 3.0: comma-joined TYPE values, pref as TYPE=pref
    const typeParts: string[] = []
    if (type !== 'other') typeParts.push(type)
    if (isPrimary) typeParts.push('pref')
    if (typeParts.length > 0) parts.push(`TYPE=${typeParts.join(',')}`)
  } else {
    // 4.0: separate TYPE=... params for each type value + TYPE=pref for primary
    if (type !== 'other') parts.push(`TYPE=${type}`)
    if (isPrimary) parts.push('TYPE=pref')
  }

  return parts.length > 0 ? ';' + parts.join(';') : ''
}

function buildIMParamsV(
  version: '3.0' | '4.0',
  type: string,
  protocol: string,
  isPrimary: boolean
): string {
  const parts: string[] = []

  if (version === '3.0') {
    const typeParts: string[] = []
    if (type !== 'other') typeParts.push(type)
    if (isPrimary) typeParts.push('pref')
    if (typeParts.length > 0) parts.push(`TYPE=${typeParts.join(',')}`)
  } else {
    // 4.0: TYPE first, then protocol, then TYPE=pref
    if (type !== 'other') parts.push(`TYPE=${type}`)
    if (protocol !== 'other') parts.push(`X-SERVICE-TYPE=${protocol}`)
    if (isPrimary) parts.push('TYPE=pref')
  }

  return parts.length > 0 ? ';' + parts.join(';') : ''
}

function buildRelatedParamsV(version: '3.0' | '4.0', type: string, isPrimary: boolean): string {
  const parts: string[] = []

  if (version === '3.0') {
    const typeParts: string[] = []
    if (type !== 'other') typeParts.push(type)
    if (isPrimary) typeParts.push('pref')
    if (typeParts.length > 0) parts.push(`TYPE=${typeParts.join(',')}`)
  } else {
    if (type !== 'other') parts.push(`TYPE=${type}`)
    if (isPrimary) parts.push('TYPE=pref')
  }

  return parts.length > 0 ? ';' + parts.join(';') : ''
}
