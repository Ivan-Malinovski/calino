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
    '/homes/team/':
      personal +
      item(
        'shared/',
        `<d:resourcetype><c:calendar/></d:resourcetype>
      <d:displayname>Team calendar</d:displayname>
      <c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>
      <d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set>`
      ),
  }
  return `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${method === 'PROPFIND' ? (paths[url.pathname] ?? item(url.pathname, '<d:resourcetype/>')) : ''}</d:multistatus>`
}
