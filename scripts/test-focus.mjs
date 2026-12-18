// A small iteration loop, not a substitute for the full check before shipping.
import { execFileSync, spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    changed: { type: 'boolean' },
    list: { type: 'boolean' },
    grep: { type: 'string', short: 'g' },
    zones: { type: 'boolean' },
  },
})
const unit = [],
  browser = []
function usage(reason) {
  console.error(
    reason,
    '\nUsage: pnpm test:focus <file.test.ts[x] | file.spec.ts> ... [-g pattern] [--zones]'
  )
  process.exit(2)
}
if (values.changed) {
  // Vitest follows the Vite import graph. Playwright specs exercise the app
  // over HTTP, so only include edited specs and any explicit extra files.
  const lines = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).split(/\r?\n/)
  const related = lines('vitest', 'list', '--filesOnly', '--project=west', '--changed=HEAD')
  for (const line of related) {
    if (line.startsWith('[west] ')) positionals.push(line.slice(7))
  }
  const specs = ['--', 'e2e']
  for (const file of [
    ...lines('git', 'diff', '--name-only', '--diff-filter=ACMRT', 'HEAD', ...specs),
    ...lines('git', 'ls-files', '--others', '--exclude-standard', ...specs),
  ]) {
    if (file.endsWith('.spec.ts')) positionals.push(file)
  }
  console.log('Selected against HEAD (include additional browser specs explicitly):')
}
if (!positionals.length) usage('No files selected. Pass explicit files or use --changed.')
for (const input of new Set(positionals)) {
  const file = relative('.', resolve(input)).replaceAll('\\', '/')
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) usage(`Not a file: ${file}`)
  if (/^src\/.*\.test\.tsx?$/.test(file)) unit.push(file)
  else if (/^e2e\/.*\.spec\.ts$/.test(file))
    browser.push(file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$')
  else usage(`Not a Calino test: ${file}`)
}
if (values.list || values.changed) console.log([...new Set(positionals)].join('\n'))
if (values.list) process.exit(0)
if (values.changed && (unit.length > 12 || browser.length > 3)) {
  usage('Large selection: pick explicit files instead (limit: 12 unit, 3 browser).')
}
function run(cmd, ...args) {
  const result = spawnSync(cmd, args, { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
if (unit.length)
  run(
    'vitest',
    'run',
    ...unit,
    ...(values.zones ? [] : ['--project=west']),
    ...(values.grep ? ['-t', values.grep] : [])
  )
if (browser.length)
  run(
    'playwright',
    'test',
    '--project=chromium',
    '--retries=0',
    ...browser,
    ...(values.grep ? ['-g', values.grep] : [])
  )
