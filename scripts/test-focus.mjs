// A small iteration loop, not a substitute for the full check before shipping.
import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { grep: { type: 'string', short: 'g' }, zones: { type: 'boolean' } },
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
if (!positionals.length) usage('Pass at least one test file.')
for (const input of new Set(positionals)) {
  const file = relative('.', resolve(input)).replaceAll('\\', '/')
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) usage(`Not a file: ${file}`)
  if (/^src\/.*\.test\.tsx?$/.test(file)) unit.push(file)
  else if (/^e2e\/.*\.spec\.ts$/.test(file))
    browser.push(file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$')
  else usage(`Not a Calino test: ${file}`)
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
