import { expect, test } from '@playwright/test'
import { clearState } from './fixtures/localstorage'
import {
  openPushSettings,
  PROVIDER,
  seedPushAccount,
  setPush,
  test as pushTest,
} from './fixtures/push'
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
          ends: { 'https://dav.invalid/push_subscription/1': 2 },
          active: 'https://dav.invalid/push_subscription/1',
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

test('a wipe outlives every write that was asked for before it', async ({ page }) => {
  await clearState(page)
  await page.goto('/')
  await expect(page.locator('[data-component="calendar-grid"]').first()).toBeVisible({
    timeout: 20_000,
  })
  const result = await page.evaluate(async () => {
    const load = (path: string) => import(path)
    const store = await load('/src/features/desktop/push/store.ts')
    const { createReceiver } = await load('/src/features/desktop/push/encryption.ts')
    const receiver = await createReceiver()
    const record = { id: 'r', endpoint: 'https://notify.invalid/upsecret', receiver }
    const exists = async () =>
      (await indexedDB.databases()).some(({ name }) => name === 'calino-push')
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const survived: number[] = []
    // Each round wipes a little later: while the database opens, while it
    // writes, and between the two attempts for a key that cannot be stored.
    for (let round = 0; round < 24; round++) {
      const writes = [
        store.saveConfig({ origin: 'https://notify.invalid', accounts: ['a'] }),
        store.saveRecord(record),
        store.saveRecord({ ...record, id: 'f', receiver: { ...receiver, extra: () => {} } }),
        store.deleteRecord('other'),
      ]
      for (let step = 0; step < round; step++) await (round % 2 ? Promise.resolve() : wait(0))
      const wipe = store.wipePushStorage()
      await Promise.allSettled([...writes, wipe])
      await wait(20)
      if (await exists()) survived.push(round)
      await store.wipePushStorage()
    }
    // Hold the database, so that every write is halfway when the wipe starts.
    await store.saveRecord(record)
    const raw = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('calino-push')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    let holding = true
    const objects = raw.transaction(['records', 'config'], 'readwrite').objectStore('records')
    const hold = () => {
      if (holding) objects.count().onsuccess = hold
    }
    hold()
    const stuck = [
      store.saveRecord({ ...record, id: 'f', receiver: { ...receiver, extra: () => {} } }),
      store.saveRecord(record),
      store.saveConfig({ origin: 'https://notify.invalid', accounts: ['a'] }),
    ]
    await wait(50)
    const held = store.wipePushStorage()
    await wait(50)
    holding = false
    raw.close()
    await Promise.allSettled([...stuck, held])
    await wait(200)
    if (await exists()) survived.push(-1)
    await store.wipePushStorage()

    // What is asked for afterwards is kept, even while the wipe still runs.
    const old = store.saveRecord(record).catch((error: { code: string }) => error.code)
    const wipe = store.wipePushStorage()
    const next = store.saveConfig({ origin: 'https://new.invalid', accounts: [] })
    await Promise.all([old, wipe, next])
    const after = { config: await store.loadConfig(), records: await store.loadRecords() }
    await store.wipePushStorage()
    return { survived, after, exists: await exists() }
  })
  expect(result).toEqual({
    survived: [],
    after: { config: { origin: 'https://new.invalid', accounts: [] }, records: [] },
    exists: false,
  })
})

pushTest(
  'push secrets stay deleted when a removal is answered after a reset',
  async ({ page, server }) => {
    await page.clock.install()
    await clearState(page)
    await seedPushAccount(page, 'a', 'Office', ['work', 'team'])
    await server.install()
    await openPushSettings(page)
    await page.getByLabel('ntfy server').fill(PROVIDER)
    await setPush(page, 'Office', true)
    await expect(page.locator('[data-component="push-settings"]')).toContainText(
      'On for 2 of 2 calendars.'
    )
    const exists = () =>
      page.evaluate(async () =>
        (await indexedDB.databases()).some(({ name }) => name === 'calino-push')
      )
    expect(await exists()).toBe(true)

    let release!: () => void
    server.holdRemoval = new Promise((resolve) => {
      release = resolve
    })
    server.refuseRemoval = true
    // The app's own module, without the page reload that normally follows.
    await page.evaluate(async () => {
      const load = (path: string) => import(path)
      const { resetPush } = await load('/src/features/desktop/push/control.ts')
      Object.assign(window, { resetting: resetPush() })
    })
    await expect.poll(() => server.removals.length).toBe(1)
    await page.clock.runFor(21_000)
    await page.evaluate(() => (window as unknown as { resetting: Promise<void> }).resetting)
    expect(await exists()).toBe(false)
    release()
    await page.waitForTimeout(1500)
    await page.clock.runFor(5000)
    expect(await exists()).toBe(false)
    await expect(page.locator('[data-component="push-cleanup"]')).toHaveCount(0)
  }
)
