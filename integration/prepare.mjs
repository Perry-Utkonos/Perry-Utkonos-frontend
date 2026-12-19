import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const runtime = resolve(root, '.tmp/runtime')
const backend = resolve(runtime, 'backend')
const backendRef = process.env.BACKEND_REF || 'feat/frontend-contracts'

function git(args, cwd = root) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || `git ${args[0]} failed`)
  return result
}

try {
  mkdirSync(runtime, { recursive: true })
  if (!existsSync(backend)) {
    console.log(`Downloading backend ${backendRef}…`)
    git(['clone', '--filter=blob:none', '--no-checkout',
      'https://github.com/Perry-Utkonos/Perry-Utkonos-backend.git', backend])
  }
  if (!existsSync(resolve(backend, '.git'))) throw new Error(`${backend} exists but is not a Git checkout`)
  if (git(['status', '--porcelain'], backend).stdout.trim()) {
    throw new Error('The runtime backend checkout has local changes; local files were left untouched')
  }
  git(['fetch', '--depth', '1', 'origin', backendRef], backend)
  git(['checkout', '--detach', 'FETCH_HEAD'], backend)
  console.log(`Backend ready: ${git(['rev-parse', '--short', 'HEAD'], backend).stdout.trim()} (${backendRef})`)

  const envPath = resolve(runtime, 'compose.env')
  if (!existsSync(envPath)) {
    const secret = () => randomBytes(48).toString('base64url')
    writeFileSync(envPath, [
      `POSTGRES_PASSWORD=${secret()}`,
      `JWT_SIGNING_KEY=${secret()}`,
      'WEB_PORT=8080',
      '',
    ].join('\n'), { flag: 'wx', mode: 0o600 })
    console.log('Created .tmp/runtime/compose.env with local secrets.')
  } else {
    console.log('Kept the existing local secrets in .tmp/runtime/compose.env.')
  }

  console.log('Ready: docker compose --env-file .tmp/runtime/compose.env -f compose.integration.yaml up --build -d')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
