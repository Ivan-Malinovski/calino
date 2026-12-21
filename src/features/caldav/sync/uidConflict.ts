// A positive result can trigger deletion of the source. Accept only a CalDAV
// precondition, either standalone or a direct child of the DAV error element.
export function hasUidConflictPrecondition(body: unknown): boolean {
  if (typeof body !== 'string' || !body.trimStart().startsWith('<')) return false
  const doc = new DOMParser().parseFromString(body.trim(), 'application/xml')
  const root = doc.documentElement
  if (!root || doc.getElementsByTagName('parsererror').length) return false
  const conditions =
    root.namespaceURI === 'DAV:' && root.localName === 'error' ? Array.from(root.children) : [root]
  return conditions.some(
    (el) =>
      el.namespaceURI === 'urn:ietf:params:xml:ns:caldav' &&
      (el.localName === 'no-uid-conflict' || el.localName === 'unique-scheduling-object-resource')
  )
}
