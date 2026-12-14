// Generates the desktop icons from the web app's logo. Tauri embeds raster
// icons (.ico, .icns, .png) at compile time and cannot use the SVG directly,
// so this runs before every `tauri dev` / `tauri build` (tauri.conf.json).
// It skips the work while the icons are newer than the logo: rewriting them
// would make Cargo recompile the app on every start.
import { execSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const desktopDir = fileURLToPath(new URL('..', import.meta.url))
const source = fileURLToPath(new URL('../../public/calino-icon.svg', import.meta.url))
const iconsDir = fileURLToPath(new URL('../src-tauri/icons', import.meta.url))
const newest = `${iconsDir}/icon.ico`

if (existsSync(newest) && statSync(newest).mtimeMs >= statSync(source).mtimeMs) {
  process.exit(0)
}

execSync(`pnpm tauri icon "${source}" --output "${iconsDir}"`, {
  cwd: desktopDir,
  stdio: 'inherit',
})
