import { expect, test } from '@playwright/test'
import { clearState } from './fixtures/localstorage'
import { encrypt } from '../src/features/desktop/push/__tests__/sender'

/**
 * Push keys need a real IndexedDB: whether a non-extractable key can be stored,
 * and still decrypts after a restart, depends on the browser.
 */
const endpoint = 'https://notify.invalid/up0123456789_-'

test('push keys survive a restart without ever being readable', async ({ page }) => {
  await clearState(page)
  await page.goto('/')
  await expect(page.locator('[data-component="calendar-grid"]').first()).toBeVisible({
    timeout: 20_000,
  })
  const databases = () =>
    page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name))
  // Nothing is created for someone who never uses push.
  expect(await databases()).not.toContain('calino-push')

  const body = await page.evaluate(async (endpoint) => {
    const load = (path: string) => import(path)
    const store = await load('/src/features/desktop/push/store.ts')
    const { createReceiver } = await load('/src/features/desktop/push/encryption.ts')
    const { registrationBody } = await load('/src/features/desktop/push/protocol.ts')
    const receiver = await createReceiver()
    await store.saveConfig({ origin: 'https://notify.invalid', accounts: ['a'] })
    await store.saveRecord({
      id: 'r',
      accountId: 'a',
      scope: { credentialId: 'c', username: 'u', serverUrl: 'https://dav.invalid/', revision: '1' },
      origin: 'https://notify.invalid',
      endpoint,
      receiver,
      created: 1,
      registrations: [
        {
          collection: 'https://dav.invalid/work/',
          topic: 't',
          locations: ['https://dav.invalid/push_subscription/1'],
          expires: 2,
          renew: 1,
        },
      ],
    })
    return registrationBody(endpoint, receiver, 0)
  }, endpoint)
  const message = encrypt('<x/>', body)

  // A fresh document holds no keys in memory. The account does not exist, so
  // the app itself must not be running push with this record: read it first.
  await page.route('**/src/foreground.tsx*', (route) => route.abort())
  await page.reload()
  const restored = await page.evaluate(async (message) => {
    const load = (path: string) => import(path)
    const store = await load('/src/features/desktop/push/store.ts')
    const { decrypt } = await load('/src/features/desktop/push/encryption.ts')
    const config = await store.loadConfig()
    const [record] = await store.loadRecords()
    const keys = Object.values(record.receiver).filter((value) => value instanceof CryptoKey)
    // A function cannot be cloned, and fails like a key that cannot be stored.
    await store.saveRecord({
      ...record,
      id: 'unstorable',
      receiver: { ...record.receiver, extra: () => {} },
    })
    const fallback = (await store.loadRecords()).find((r: { id: string }) => r.id === 'unstorable')
    const result = {
      config,
      locations: record.registrations[0].locations,
      keys: keys.length,
      extractable: keys.some((key) => (key as CryptoKey).extractable),
      text: await decrypt(
        record.receiver,
        Uint8Array.from(atob(message), (c) => c.charCodeAt(0))
      ),
      fallback: { receiver: fallback.receiver, locations: fallback.registrations[0].locations },
      localStorage: JSON.stringify(localStorage),
    }
    await store.wipePushStorage()
    return result
  }, message)
  expect(restored).toMatchObject({
    config: { origin: 'https://notify.invalid', accounts: ['a'] },
    locations: ['https://dav.invalid/push_subscription/1'],
    extractable: false,
    text: '<x/>',
  })
  expect(restored.keys).toBeGreaterThan(0)
  // Without the key, what is needed to remove the registration is still kept.
  expect(restored.fallback.receiver).toBeUndefined()
  expect(restored.fallback.locations).toEqual(['https://dav.invalid/push_subscription/1'])
  expect(restored.localStorage).not.toContain('notify.invalid')
  expect(await databases()).not.toContain('calino-push')
})
