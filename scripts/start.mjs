import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const config = new URL('../.env', import.meta.url)
if (!existsSync(config)) await import('./init.mjs')
process.loadEnvFile(fileURLToPath(config))
execFileSync('docker', ['compose', 'up', '-d', '--build', '--wait'], {
  cwd: root, stdio: 'inherit'
})
console.log('LedgerFlow is ready at http://127.0.0.1:' + (process.env.APP_PORT || 8180))
console.log('Choose Connect and use OPERATOR_TOKEN from the local .env file.')
