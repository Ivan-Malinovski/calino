import { expect, test as base, type Page } from '@playwright/test'
import { encrypt, ns } from '../../src/features/desktop/push/__tests__/sender'
import { seedAccount } from './localstorage'

/**
 * A synthetic WebDAV Push server and ntfy provider behind `https://*.invalid`.
 *
 * Push needs HTTPS origins, so the page's `fetch` is replaced for those hosts.
 * Ordinary CalDAV requests go on to the mock CalDAV server, which makes a push
 * end in a real sync. Registrations live here in Node: they outlast reloads and
 * are shared between tabs, like on a real server. No request leaves the computer.
 */
export const PROVIDER = 'https://notify.invalid'

interface Call {
  method: string
  url: string
  body: string
}
interface Answer {
  status: number
  headers?: Record<string, string>
  body?: string
}
interface FixtureWindow extends Window {
  pushDav: (call: Call) => Promise<Answer | null>
  pushStreams: Map<string, { send: (data: string) => void; close: () => void }>
}

const ACCOUNTS = {
  a: { server: 'https://dav-a.invalid/mock-caldav-push/dav/', home: 'calendars/usera/' },
  b: { server: 'https://dav-b.invalid/mock-caldav-push-b/dav/', home: 'calendars/userpb/' },
}
export type PushAccount = keyof typeof ACCOUNTS
export const collection = (account: PushAccount, calendar: string): string =>
  ACCOUNTS[account].server + ACCOUNTS[account].home + calendar + '/'

export async function seedPushAccount(
  page: Page,
  account: PushAccount,
  name: string,
  calendars: string[]
): Promise<void> {
  await seedAccount(page, {
    id: 'push-' + account,
    name,
    serverUrl: ACCOUNTS[account].server,
    username: 'user' + account,
    password: 'synthetic',
    calendars: calendars.map((path) => ({
      id: `push-${account}-${path}`,
      name: `${name} ${path}`,
      path: ACCOUNTS[account].home + path + '/',
    })),
  })
}

export class PushServer {
  readonly registrations = new Map<string, Call>()
  readonly posts: string[] = []
  readonly removals: string[] = []
  refuseRemoval = false
  /** Removes the registration, but the answer never reaches the page. */
  loseRemoval = false
  /** Removals are answered once this settles. */
  holdRemoval?: Promise<void>
  private next = 1
  private readonly added: string[] = []

  constructor(private readonly page: Page) {}

  /** `null` passes the request on to the mock CalDAV server. */
  private async answer({ method, url, body }: Call): Promise<Answer | null> {
    const { pathname } = new URL(url)
    if (method === 'DELETE' && pathname.startsWith('/push_subscription/')) {
      this.removals.push(url)
      await this.holdRemoval
      if (this.refuseRemoval) return { status: 409 }
      const status = this.registrations.delete(url) ? 204 : 404
      if (this.loseRemoval) throw new Error('Connection lost')
      return { status }
    }
    if (method === 'OPTIONS') return { status: 200, headers: { DAV: '1, webdav-push' } }
    if (method === 'PROPFIND' && body.includes(ns))
      return {
        status: 207,
        body: `<multistatus xmlns="DAV:" xmlns:p="${ns}"><response><href>${pathname}</href>
          <propstat><prop><p:topic>${pathname}</p:topic><p:transports><p:web-push/></p:transports>
          <p:supported-triggers><p:content-update><depth>1</depth></p:content-update></p:supported-triggers>
          </prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`,
      }
    if (method === 'POST') {
      const location = `/push_subscription/${this.next++}`
      this.posts.push(url)
      this.registrations.set(new URL(location, url).href, { method, url, body })
      return {
        status: 201,
        headers: { Location: location, Expires: body.match(/<expires>([^<]+)<\/expires>/)![1] },
      }
    }
    return null
  }

  async install(options: { native?: boolean; providerBlocked?: boolean } = {}): Promise<void> {
    const context = this.page.context()
    await context.exposeFunction('pushDav', (call: Call) => this.answer(call))
    await context.addInitScript(
      ({ provider, native, providerBlocked }) => {
        const fixture = window as unknown as FixtureWindow
        const streams: FixtureWindow['pushStreams'] = (fixture.pushStreams = new Map())
        const original = window.fetch.bind(window)
        const open = (topic: string) => JSON.stringify({ event: 'open', topic })
        window.fetch = async (input, init) => {
          const request = input instanceof Request ? input : undefined
          const url = new URL(request?.url ?? String(input), location.href)
          if (!url.hostname.endsWith('.invalid')) return original(input, init)
          const signal = init?.signal ?? request?.signal
          if (url.origin === provider) {
            // What a provider without CORS headers looks like to a page.
            if (providerBlocked) throw new TypeError('Failed to fetch')
            if (url.search === '?up=1') return Response.json({ unifiedpush: { version: 1 } })
            const topic = url.pathname.split('/')[1]
            const encoder = new TextEncoder()
            const body = new ReadableStream<Uint8Array>({
              start(controller) {
                const send = (data: string) =>
                  controller.enqueue(encoder.encode(`event: message\ndata: ${data}\n\n`))
                const close = () => {
                  if (streams.delete(topic)) controller.close()
                }
                streams.set(topic, { send, close })
                signal?.addEventListener('abort', close)
                send(open(topic))
              },
            })
            return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
          }
          const method = init?.method ?? request?.method ?? 'GET'
          const text =
            typeof init?.body === 'string' ? init.body : ((await request?.clone().text()) ?? '')
          const answer = await fixture.pushDav({ method, url: url.href, body: text })
          if (answer)
            return new Response(answer.body ?? null, {
              status: answer.status,
              headers: answer.headers,
            })
          const response = await original(url.pathname + url.search, {
            method,
            headers: init?.headers ?? request?.headers,
            body: text || undefined,
            signal,
          })
          const empty = [204, 304].includes(response.status)
          return new Response(
            empty ? null : (await response.text()).replaceAll(location.origin, url.origin),
            { status: response.status, headers: response.headers }
          )
        }
        if (!native) return

        class Channel {
          send: (data: string) => void
          constructor(send: (data: string) => void) {
            this.send = send
          }
        }
        const ids = new Map<string, string>()
        const commands: Record<string, (args: Record<string, unknown>) => unknown> = {
          push_available: () => true,
          ntfy_stream: ({ endpoint, events, id }) => {
            const topic = new URL(String(endpoint)).pathname.slice(1)
            const { send } = events as Channel
            ids.set(String(id), topic)
            return new Promise<void>((resolve) => {
              const close = () => {
                streams.delete(topic)
                resolve()
              }
              streams.set(topic, { send, close })
              send(open(topic))
            })
          },
          stop_ntfy: ({ id }) => streams.get(ids.get(String(id)) ?? '')?.close(),
          shortcut_backend: () => 'native',
          mini_active: () => false,
        }
        Object.assign(window, {
          __TAURI__: {
            core: {
              Channel,
              invoke: async (command: string, args: Record<string, unknown>) =>
                commands[command]?.(args),
            },
          },
        })
      },
      {
        provider: PROVIDER,
        native: !!options.native,
        providerBlocked: !!options.providerBlocked,
      }
    )
  }

  /** Changes a calendar on the server the way another client would. */
  async addEvent(account: PushAccount, calendar: string, title: string): Promise<void> {
    const pad = (value: number) => String(value).padStart(2, '0')
    const now = new Date()
    // A day shows few events before "+ more", and parallel tests share the calendars.
    const day = 1 + ((test.info().parallelIndex * 4 + this.added.length) % 28)
    const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(day)}`
    const uid = title.replace(/\W+/g, '-')
    const [, mount, path] = new URL(collection(account, calendar)).pathname.match(
      /^(\/[^/]+)(\/.*)$/
    )!
    const url = `${mount}/__test__/mutate?path=${encodeURIComponent(`${path}${uid}.ics`)}`
    const response = await this.page.request.post(url, {
      data: [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Calino//Push fixture//EN',
        'BEGIN:VEVENT',
        `UID:${uid}`,
        `DTSTAMP:${date}T000000Z`,
        `DTSTART;VALUE=DATE:${date}`,
        `SUMMARY:${title}`,
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n'),
    })
    expect(response.status()).toBe(204)
    this.added.push(url)
  }

  async cleanUp(): Promise<void> {
    for (const url of this.added) await this.page.request.post(url + '&remove=1')
  }

  /** Sends the encrypted message for one calendar to whoever registered it. */
  async notify(page: Page, url: string): Promise<void> {
    const registered = [...this.registrations.values()].filter((call) => call.url === url)
    expect(registered).toHaveLength(1)
    const [{ body }] = registered
    const topic = body.match(/\/(up[\w-]{12})\?up=1/)![1]
    const message = encrypt(
      `<push-message xmlns="${ns}"><topic>${new URL(url).pathname}</topic><content-update/></push-message>`,
      body
    )
    const data = JSON.stringify({ event: 'message', topic, encoding: 'base64', message })
    await page.evaluate(
      ([topic, data]) => (window as unknown as FixtureWindow).pushStreams.get(topic)!.send(data),
      [topic, data]
    )
  }

  async disconnect(page: Page): Promise<void> {
    await page.evaluate(() => {
      for (const { close } of (window as unknown as FixtureWindow).pushStreams.values()) close()
    })
  }
}

export const test = base.extend<{ server: PushServer }>({
  server: async ({ page }, provide) => {
    const server = new PushServer(page)
    await provide(server)
    await server.cleanUp()
  },
})

/** The checkbox itself is visually hidden; its label draws the switch. */
export async function setPush(page: Page, account: string, on: boolean): Promise<void> {
  const box = page.getByRole('checkbox', { name: `Push updates for ${account}` })
  await expect(box).toBeEnabled()
  await expect(box).toBeChecked({ checked: !on })
  await page.locator('label[data-component="toggle"]').filter({ has: box }).click()
  await expect(box).toBeChecked({ checked: on })
}

/** The first page of a run also waits for Vite to compile the app. */
export async function openPushSettings(page: Page): Promise<void> {
  await page.goto('/settings')
  await expect(page.locator('[data-component="push-settings"]')).toBeVisible({ timeout: 25_000 })
}

export const openStreams = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as FixtureWindow).pushStreams.size)
