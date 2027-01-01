import { encode, type Receiver } from './encryption'

const push = 'https://bitfire.at/webdav-push'
const dav = 'DAV:'
export const properties = `<propfind xmlns="DAV:" xmlns:p="${push}"><prop>
<p:transports/><p:topic/><p:supported-triggers/></prop></propfind>`

function requireValid(value: unknown): asserts value {
  if (!value) throw new Error('Invalid WebDAV Push response')
}

function root(xml: string, ns: string, name: string, limit: number) {
  // Bound parser work before DOM construction. Never allow DTDs or entities.
  requireValid(xml.length <= limit && !xml.includes('<!') && xml.split('<').length <= 256)
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const element = doc.documentElement
  requireValid(
    element.namespaceURI === ns &&
      element.localName === name &&
      !doc.getElementsByTagNameNS('*', 'parsererror').length
  )
  return element
}

function children(parent: Element, ns: string, name: string) {
  return Array.from(parent.children).filter((e) => e.namespaceURI === ns && e.localName === name)
}
function one(parent: Element, ns: string, name: string) {
  const found = children(parent, ns, name)
  requireValid(found.length === 1)
  return found[0]
}
function scalar(e: Element) {
  requireValid(!e.childElementCount && e.textContent?.trim())
  return e.textContent.trim()
}

export function collectionTopic(xml: string, collection: string) {
  const response = one(root(xml, dav, 'multistatus', 32768), dav, 'response')
  requireValid(new URL(scalar(one(response, dav, 'href')), collection).href === collection)
  const props = children(response, dav, 'propstat')
    .filter((stat) => /^HTTP\/\d(?:\.\d)? 200(?: |$)/.test(scalar(one(stat, dav, 'status'))))
    .map((stat) => one(stat, dav, 'prop'))
  function property(name: string) {
    const matches = props.flatMap((prop) => children(prop, push, name))
    requireValid(matches.length === 1)
    return matches[0]
  }
  one(property('transports'), push, 'web-push')
  const trigger = one(property('supported-triggers'), push, 'content-update')
  requireValid(['1', 'infinity'].includes(scalar(one(trigger, dav, 'depth'))))
  const topic = scalar(property('topic'))
  requireValid(topic.length <= 512)
  return topic
}

/** The topic only says which known registration changed. Never build a URL from it. */
export function notificationTopic(xml: string) {
  try {
    const message = root(xml, push, 'push-message', 4096)
    one(message, push, 'content-update')
    return scalar(one(message, push, 'topic'))
  } catch {
    return undefined
  }
}

function https(value: string) {
  const url = new URL(value)
  requireValid(
    url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
  )
  return url
}

/** `others` are the DAV server and proxy. They must not double as the provider. */
export function validOrigin(origin: string, ...others: (string | null | undefined)[]) {
  try {
    const url = https(origin)
    return (
      (origin === url.origin || origin === url.origin + '/') &&
      others.every((other) => !other || url.origin !== new URL(other).origin)
    )
  } catch {
    return false
  }
}

export function createEndpoint(origin: string) {
  const url = https(origin)
  requireValid(origin === url.origin || origin === url.origin + '/')
  // ntfy reserves up + 12 base64url characters for UnifiedPush rate limiting.
  return url.origin + '/up' + encode(crypto.getRandomValues(new Uint8Array(9)))
}

export function registrationBody(endpoint: string, receiver: Receiver, expires: number) {
  const url = https(endpoint)
  requireValid(
    endpoint === url.href && /^\/up[\w-]{12}$/.test(url.pathname) && !/[<>&]/.test(endpoint)
  )
  return `<push-register xmlns="${push}" xmlns:D="DAV:">
<subscription><web-push-subscription>
<push-resource>${endpoint}?up=1</push-resource>
<content-encoding>aes128gcm</content-encoding>
<subscription-public-key type="p256dh">${encode(receiver.publicKey)}</subscription-public-key>
<auth-secret>${encode(receiver.auth)}</auth-secret>
</web-push-subscription></subscription>
<trigger><content-update><D:depth>1</D:depth></content-update></trigger>
<expires>${new Date(expires).toUTCString()}</expires></push-register>`
}

// Limit destructive requests to RustiCal's registration route, even for
// same-origin Locations. Reject normalized dot segments and encoded separators.
export function registrationUrl(collection: string, location: string) {
  const origin = https(collection).origin
  const path = location.startsWith(origin + '/') ? location.slice(origin.length) : location
  requireValid(/^\/push_subscription\/[A-Za-z0-9_-]{1,128}$/.test(path))
  requireValid(origin + path !== collection)
  return origin + path
}
