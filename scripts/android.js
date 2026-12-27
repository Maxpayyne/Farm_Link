import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const androidDir = path.join(root, 'android')
const windows = process.platform === 'win32'
const gradlew = windows ? 'gradlew.bat' : './gradlew'

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: windows && command === 'gradlew.bat',
  })
  if (result.error) {
    console.error(result.error.message)
    process.exit(1)
  }
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run(gradlew, ['assembleDebug'], androidDir)

const apk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
if (process.argv.includes('--install')) {
  run('adb', ['install', '-r', apk], root)
  console.log(`Installed ${apk}`)
} else {
  console.log(`\nDebug APK: ${apk}`)
}
