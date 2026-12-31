import { z } from 'zod'

// Vite inlines the entire document before the browser's config loader runs.
// Reject exposed credentials here, including when the mode flag was forgotten.
const encrypted = z.object({ ciphertext: z.string(), iv: z.string(), salt: z.string() })
const bundleSchema = z.object({
  credentialMode: z.never().optional(),
  accounts: z
    .array(
      z.object({
        url: encrypted,
        username: encrypted,
        password: encrypted,
        headers: z.record(z.string(), encrypted).optional(),
      })
    )
    .optional(),
  webcalSubscriptions: z.array(z.object({ url: encrypted })).optional(),
})

export function assertBundledConfig(config: unknown): void {
  if (!bundleSchema.safeParse(config).success) {
    throw new Error(
      'Refusing to bundle calino.config.json. Build-time credentials must be encrypted. Mount plaintext configuration at runtime only.'
    )
  }
}
