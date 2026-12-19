import { z } from 'zod'

const domain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)
const alias = z.object({ from: domain, to: domain, plusDomain: z.boolean().optional() })
const email = z.string().trim().toLowerCase().email()
export interface AttendeeRules {
  hidden: Set<string>
  domainAliases: Map<string, z.infer<typeof alias>>
}

function entries<T>(raw: unknown, schema: z.ZodType<T>): T[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) {
    console.warn('[configLoader] Expected an array of attendee suggestion rules')
    return []
  }
  return raw.flatMap((value) => {
    const result = schema.safeParse(value)
    if (result.success) return [result.data]
    console.warn('[configLoader] Skipping invalid attendee suggestion rule')
    return []
  })
}

export function loadAttendeeRules(raw: unknown): AttendeeRules | undefined {
  if (raw === undefined) return
  const rules = z
    .object({ hidden: z.unknown().optional(), domainAliases: z.unknown().optional() })
    .safeParse(raw)
  if (!rules.success) {
    console.warn('[configLoader] Ignoring invalid attendeeSuggestions')
    return
  }
  return {
    hidden: new Set(entries(rules.data.hidden, email)),
    domainAliases: new Map(
      entries(rules.data.domainAliases, alias).map((rule) => [rule.from, rule])
    ),
  }
}

/** Apply at most one exact domain rule, never to the user's typed address. */
export function aliasAddress(address: string, rules: AttendeeRules): string | null {
  const [local, host] = address.split('@')
  const rule = rules.domainAliases.get(host)
  if (!rule) return address
  const split = rule.plusDomain ? local.indexOf('+') : -1
  const result =
    split < 0 ? `${local}@${rule.to}` : `${local.slice(0, split)}@${local.slice(split + 1)}`
  return email.safeParse(result).success ? result : null
}
