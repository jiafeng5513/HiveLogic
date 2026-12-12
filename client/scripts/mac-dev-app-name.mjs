/**
 * Dev launches Electron.app. The Dock caches that bundle path's icon and
 * shows it again for a frame on quit, after the runtime dock.setIcon() is
 * cleared. Rename the bundle so the Dock binds the HiveLogic icon instead.
 * Packaged builds get the same from electron-builder productName and icon.icns.
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP_NAME = 'HiveLogic'
const BUNDLE_ID = 'com.hivelogic.client'
const ICON_FILE = 'hivelogic.icns'
const clientRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const appVersion = JSON.parse(readFileSync(join(clientRoot, 'package.json'), 'utf8')).version

if (process.platform !== 'darwin') {
  process.exit(0)
}

const require = createRequire(import.meta.url)
const electronPkg = dirname(require.resolve('electron/package.json'))
const pathFile = join(electronPkg, 'path.txt')
if (!existsSync(pathFile)) {
  console.warn('[mac-dev-app-name] electron path.txt missing, skip')
  process.exit(0)
}

const distDir = join(electronPkg, 'dist')
const legacyApp = join(distDir, 'Electron.app')
const namedApp = join(distDir, `${APP_NAME}.app`)
let renamed = false
if (existsSync(legacyApp)) {
  try {
    if (existsSync(namedApp)) rmSync(namedApp, { recursive: true, force: true })
    renameSync(legacyApp, namedApp)
    renamed = true
  } catch (error) {
    console.warn('[mac-dev-app-name] could not rename Electron.app', error)
  }
}
const appBundle = existsSync(namedApp) ? namedApp : legacyApp
const relExec = `${basename(appBundle)}/Contents/MacOS/Electron`
if (readFileSync(pathFile, 'utf8').trim() !== relExec) {
  writeFileSync(pathFile, relExec)
}
const plist = join(appBundle, 'Contents', 'Info.plist')
if (!existsSync(plist)) {
  console.warn('[mac-dev-app-name] Info.plist missing, skip')
  process.exit(0)
}

function readKey(key) {
  try {
    return execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', plist], {
      encoding: 'utf8'
    }).trim()
  } catch {
    return ''
  }
}

const resourcesDir = join(appBundle, 'Contents', 'Resources')
const iconPng = join(clientRoot, 'resources', 'icon.png')
const iconFallback = join(clientRoot, 'resources', 'icon.icns')
const iconDest = join(resourcesDir, ICON_FILE)
// Cmd+Q drops the runtime Dock icon and shows the bundle icon. That lookup
// still finds electron.icns, and an incomplete icns is ignored in favor of
// the cached Electron artwork.
const electronIcon = join(resourcesDir, 'electron.icns')

function fileHash(path) {
  if (!existsSync(path)) return ''
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function buildIcns(pngPath) {
  const dir = mkdtempSync(join(tmpdir(), 'hivelogic-icon-'))
  const iconset = join(dir, 'icon.iconset')
  mkdirSync(iconset)
  const sizes = [
    [16, 'icon_16x16.png'],
    [32, 'icon_16x16@2x.png'],
    [32, 'icon_32x32.png'],
    [64, 'icon_32x32@2x.png'],
    [128, 'icon_128x128.png'],
    [256, 'icon_128x128@2x.png'],
    [256, 'icon_256x256.png'],
    [512, 'icon_256x256@2x.png'],
    [512, 'icon_512x512.png'],
    [1024, 'icon_512x512@2x.png']
  ]
  for (const [px, name] of sizes) {
    execFileSync('sips', ['-z', String(px), String(px), pngPath, '--out', join(iconset, name)], {
      stdio: 'ignore'
    })
  }
  const out = join(dir, 'icon.icns')
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', out], { stdio: 'ignore' })
  return { dir, out }
}

let built = null
if (existsSync(iconPng)) {
  try {
    built = buildIcns(iconPng)
  } catch (error) {
    console.warn('[mac-dev-app-name] iconutil failed, using resources/icon.icns', error)
  }
}

const iconSrc = built?.out && existsSync(built.out) ? built.out : iconFallback
const srcHash = fileHash(iconSrc)
const iconReady = srcHash !== '' && srcHash === fileHash(iconDest) && srcHash === fileHash(electronIcon)
const plistReady =
  readKey('CFBundleName') === APP_NAME &&
  readKey('CFBundleDisplayName') === APP_NAME &&
  readKey('CFBundleIdentifier') === BUNDLE_ID &&
  readKey('CFBundleIconFile') === ICON_FILE &&
  readKey('CFBundleShortVersionString') === appVersion &&
  readKey('CFBundleVersion') === appVersion

if (iconReady && plistReady && !renamed) {
  if (built) rmSync(built.dir, { recursive: true, force: true })
  process.exit(0)
}

const iconChanged = !iconReady
if (!existsSync(iconSrc)) {
  console.warn('[mac-dev-app-name] no icon source, bundle icon unchanged')
} else if (iconChanged) {
  copyFileSync(iconSrc, iconDest)
  copyFileSync(iconSrc, electronIcon)
}
if (built) rmSync(built.dir, { recursive: true, force: true })

function replaceKey(key, value) {
  execFileSync('plutil', ['-replace', key, '-string', value, plist])
}

replaceKey('CFBundleName', APP_NAME)
replaceKey('CFBundleDisplayName', APP_NAME)
replaceKey('CFBundleIdentifier', BUNDLE_ID)
replaceKey('CFBundleIconFile', ICON_FILE)
replaceKey('CFBundleShortVersionString', appVersion)
replaceKey('CFBundleVersion', appVersion)
execFileSync('codesign', ['--force', '--sign', '-', appBundle], { stdio: 'inherit' })

const lsregister =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'
if (existsSync(lsregister)) {
  try {
    execFileSync(lsregister, ['-f', appBundle], { stdio: 'ignore' })
  } catch {
    // Icon still updates on the next full relaunch.
  }
}

if (iconChanged || renamed) {
  // Dock keeps the previous bitmap for Electron.app until it restarts.
  try {
    execFileSync('killall', ['iconservicesagent'], { stdio: 'ignore' })
  } catch {
    // agent may already be stopped
  }
  try {
    execFileSync('killall', ['Dock'], { stdio: 'ignore' })
  } catch {
    // Dock restarts itself; a failure here only keeps the old cache.
  }
}
console.log(`[mac-dev-app-name] ${APP_NAME} ${appVersion}`)
