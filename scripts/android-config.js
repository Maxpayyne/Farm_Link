// Capacitor copies capacitor.config.json into the Android project during `cap sync`.
// Without FARMLINK_SERVER_URL the APK serves the bundled build and uses its on-device
// local API. Set FARMLINK_SERVER_URL to load a deployed CropPlace site instead and use
// its server API, without committing a deployment URL to capacitor.config.json.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const target = path.join(root, 'android', 'app', 'src', 'main', 'assets', 'capacitor.config.json')
const url = process.env.FARMLINK_SERVER_URL?.trim()

if (!existsSync(target)) {
  console.warn('Android Capacitor config not found. Run `npx cap sync android` first.')
  process.exit(0)
}

const config = JSON.parse(readFileSync(target, 'utf8'))
if (url) {
  let parsed
  try { parsed = new URL(url) } catch { console.error('FARMLINK_SERVER_URL must be an absolute URL, e.g. https://farmlink.example.com'); process.exit(1) }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    console.error('FARMLINK_SERVER_URL must use http or https.')
    process.exit(1)
  }
  config.server = { ...config.server, url: parsed.toString().replace(/\/$/, '') }
  if (parsed.protocol === 'http:') config.server.cleartext = true
  console.log(`Android WebView will load ${config.server.url}`)
} else {
  if (config.server) delete config.server
  console.log('FARMLINK_SERVER_URL is not set. The APK will use on-device local mode.')
}
writeFileSync(target, JSON.stringify(config, null, '\t') + '\n')
