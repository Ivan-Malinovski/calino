export const davRoot = '/multi-dav/'

function item(path: string, props: string) {
  return `<d:response><d:href>${path}</d:href><d:propstat><d:prop>${props}</d:prop>
    <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
}

export function multiHomeResponse(url: URL, method: string, extra = '') {
  const personal = item(
    '/homes/me/personal/',
    '<d:resourcetype><c:calendar/></d:resourcetype><d:displayname>My calendar</d:displayname>'
  )
  const teamProps = `<d:resourcetype><c:calendar/></d:resourcetype>
    <d:displayname>Team calendar</d:displayname>
    <c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>
    <d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set>`
  const paths: Record<string, string> = {
    [davRoot]: item(
      davRoot,
      '<d:current-user-principal><d:href>/people/me/</d:href></d:current-user-principal>'
    ),
    '/people/me/': item(
      '/people/me/',
      `<c:calendar-home-set>
      <d:href>/homes/me/</d:href><d:href>../../homes/team/</d:href>
      <d:href>${url.origin}/homes/team/</d:href>${extra}</c:calendar-home-set>`
    ),
    '/homes/me/': personal,
    '/homes/team/': item('shared/', teamProps) + item('/homes/team/shared/', teamProps),
  }
  return `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${method === 'PROPFIND' ? (paths[url.pathname] ?? item(url.pathname, '<d:resourcetype/>')) : ''}</d:multistatus>`
}

export function metadataResponse(url: URL, method: string, body: string) {
  const team = url.pathname === '/homes/team/'
  const owner = (path: string, principal: string) =>
    item(
      path,
      `<d:owner><d:href>${principal}</d:href></d:owner>
      <d:current-user-principal><d:href>/people/me/</d:href></d:current-user-principal>`
    )
  const feed = (path: string, name: string) =>
    item(
      path,
      `<d:resourcetype><cs:subscribed/></d:resourcetype>
      <d:displayname>${name}</d:displayname><cs:source><d:href>${url.origin}/${name}.ics</d:href></cs:source>`
    )
  let entries: string
  if (url.pathname === '/people/group/') {
    entries = item(
      url.pathname,
      '<c:calendar-user-address-set><d:href>mailto:group@example.test</d:href></c:calendar-user-address-set>'
    )
  } else if (body.includes('<d:owner')) {
    entries = team
      ? owner('shared/', '../../people/group/') + owner('/homes/team/shared', '/people/group/')
      : owner('personal/', '/people/me/')
  } else if (body.includes('cs:source')) {
    entries = team
      ? feed('feed/', 'TeamFeed') + feed('/homes/team/feed/', 'TeamFeed')
      : feed('feed/', 'PersonalFeed')
  } else return multiHomeResponse(url, method)
  return `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/">${entries}</d:multistatus>`
}
