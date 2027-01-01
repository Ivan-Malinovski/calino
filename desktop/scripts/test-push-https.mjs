// Run from the repository root outside the socket-restricted sandbox.
// No application profile, account, persistent trust settings or real provider.
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'

const dir = mkdtempSync(join(tmpdir(), 'calino-push-'))
const key = join(dir, 'key.pem')
const cert = join(dir, 'cert.pem')
let server
try {
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-keyout',
      key,
      '-out',
      cert,
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-addext',
      'basicConstraints=critical,CA:FALSE',
    ],
    { stdio: 'ignore' }
  )
  const pem = readFileSync(cert, 'utf8')
  const seen = []
  const topic = 'up0123456789_-'
  server = createServer({ cert: pem, key: readFileSync(key) }, (req, res) => {
    assert.equal(req.method, 'GET')
    for (const name of ['authorization', 'cookie', 'proxy-authorization']) {
      if (req.headers[name]) throw new Error('Unexpected credential header')
    }
    seen.push(req.url)
    if (req.url === '/' + topic + '?up=1') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': 'probe=synthetic; Secure; Path=/',
      })
      res.end('{"unifiedpush":{"version":1}}')
    } else {
      assert.equal(req.url, '/' + topic + '/sse')
      assert.equal(req.headers.accept, 'text/event-stream')
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
      for (const event of ['open', 'keepalive'])
        res.write('data: ' + JSON.stringify({ event, topic }) + '\n\n')
      res.end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const child = spawn(
    'cargo',
    [
      'test',
      '--offline',
      '--locked',
      '--features',
      'experimental-webdav-push',
      'push::tests::synthetic_https_stream',
      '--',
      '--ignored',
      '--exact',
    ],
    {
      cwd: new URL('../src-tauri/', import.meta.url),
      stdio: 'inherit',
      env: {
        ...process.env,
        CARGO_PROFILE_TEST_DEBUG: '0',
        CALINO_FIXTURE_PORT: String(server.address().port),
        CALINO_FIXTURE_PEM: pem,
      },
    }
  )
  const [code] = await once(child, 'exit')
  assert.equal(code, 0)
  assert.deepEqual(seen, ['/' + topic + '?up=1', '/' + topic + '/sse'])
} finally {
  server?.close()
  rmSync(dir, { recursive: true, force: true })
}
