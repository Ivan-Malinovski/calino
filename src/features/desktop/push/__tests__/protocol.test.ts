import { expect, it } from 'vitest'
import {
  collectionTopic,
  createEndpoint,
  notificationTopic,
  registrationUrl,
  validOrigin,
} from '../protocol'

const collection = 'https://dav.invalid/dav/personal/'
const push = 'https://bitfire.at/webdav-push'
const props = `<multistatus xmlns="DAV:" xmlns:p="${push}"><response>
<href>/dav/personal/</href><propstat><prop>
<p:topic>one</p:topic><p:transports><p:web-push/></p:transports>
<p:supported-triggers><p:content-update><depth>1</depth></p:content-update></p:supported-triggers>
</prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`

it('requires successful namespaced properties on the exact collection and member depth', () => {
  expect(collectionTopic(props, collection)).toBe('one')
  expect(collectionTopic(props.replace('>1<', '>infinity<'), collection)).toBe('one')
  for (const bad of [
    props.replace('>1<', '>0<'),
    props.replace('200', '404'),
    props.replace(push, 'fake:'),
    props.replace('personal', 'other'),
    props.replace('<p:web-push/>', ''),
  ]) {
    expect(() => collectionTopic(bad, collection)).toThrow()
  }
})
it('only accepts a matching direct topic and content update, ignoring token and href', () => {
  const xml = `<push-message xmlns="${push}" xmlns:d="DAV:"><topic>one</topic><content-update>
  <d:sync-token>bogus</d:sync-token><d:href>https://untrusted.invalid</d:href></content-update></push-message>`
  expect(notificationTopic(xml)).toBe('one')
  for (const bad of [
    xml.slice(0, -2),
    xml.replace(push, 'fake:'),
    xml.replace('<topic>', '<topic>one</topic><topic>'),
    xml.replaceAll('content-update', 'property-update'),
    '<!DOCTYPE push-message>' + xml,
    ' '.repeat(4096) + xml,
  ]) {
    expect(notificationTopic(bad)).toBeUndefined()
  }
})
it('keeps the provider separate from the calendar server and proxy', () => {
  const origin = 'https://push.invalid'
  expect(validOrigin(origin)).toBe(true)
  expect(validOrigin(origin + '/', 'https://dav.invalid/x/', null, undefined)).toBe(true)
  expect(validOrigin(origin, 'https://dav.invalid/', origin + '/proxy')).toBe(false)
  for (const bad of ['', 'push.invalid', 'http://push.invalid', origin + '/topic']) {
    expect(validOrigin(bad)).toBe(false)
  }
})
it('accepts only HTTPS origins and creates a fresh opaque ntfy topic', () => {
  const origin = 'https://push.invalid'
  const first = createEndpoint(origin)
  expect(first).toMatch(/^https:\/\/push\.invalid\/up[\w-]{12}$/)
  expect(first).not.toBe(createEndpoint(origin))
  for (const bad of [
    '',
    'http://push.invalid',
    'https://me@push.invalid',
    origin + '/topic',
    origin + '?token=1',
    origin + '#x',
  ]) {
    expect(() => createEndpoint(bad)).toThrow()
  }
})
it('restricts DELETE to same-origin root RustiCal subscriptions', () => {
  const path = '/push_subscription/abc-123'
  const absolute = 'https://dav.invalid' + path
  expect(registrationUrl(collection, path)).toBe(absolute)
  expect(registrationUrl(collection, absolute)).toBe(absolute)
  for (const bad of [
    collection,
    '/',
    path + '/..',
    path + '%2fother',
    path + '?x',
    path + '#x',
    'https://dav.invalid.evil' + path,
    'https://x@dav.invalid' + path,
    '//evil.invalid' + path,
    'http://dav.invalid' + path,
    '/dav/personal/',
  ]) {
    expect(() => registrationUrl(collection, bad)).toThrow()
  }
})
