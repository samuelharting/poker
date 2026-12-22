import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

// Static 3D assets (GLB models, landing stills). A bare URL carries no content
// hash, so it cannot be "immutable": a day of cache with a week of
// stale-while-revalidate means a returning player never waits on them, and a
// changed file still reaches everyone within a day.
const STATIC_ASSET_CACHE = 'public, max-age=86400, stale-while-revalidate=604800'
// The app asks for most models as `<path>?v=<hash of the file>` (lib/assetVersion.ts):
// those URLs change whenever the file does, so they are cached for a year, never revalidated.
const VERSIONED_ASSET_CACHE = 'public, max-age=31536000, immutable'

/** `{ "/models/dog/dog.glb": "<10 hex>" }` for every model and baked map under public/models (lib/assetVersion.ts). */
function modelVersions() {
  const root = path.join(process.cwd(), 'public')
  const versions = {}
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (/\.(glb|jpe?g|webp)$/i.test(entry.name)) {
        versions[`/${path.relative(root, file).split(path.sep).join('/')}`] = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 10)
      }
    }
  }
  try {
    walk(path.join(root, 'models'))
  } catch {
    return {}
  }
  return versions
}

const nextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  env: {
    NEXT_PUBLIC_MODEL_VERSIONS: JSON.stringify(modelVersions()),
  },
  turbopack: {
    root: process.cwd(),
  },
  experimental: {
    webpackBuildWorker: false,
  },
  async headers() {
    const rules = ['/models/:path*', '/landing/:path*'].map(source => ({
      source,
      headers: [{ key: 'Cache-Control', value: STATIC_ASSET_CACHE }],
    }))
    // Production only: in dev a rebuilt model keeps its old ?v until the server restarts.
    // Listed last, so it wins over the rule above for the same header.
    if (process.env.NODE_ENV === 'production') {
      rules.push({
        source: '/models/:path*',
        has: [{ type: 'query', key: 'v' }],
        headers: [{ key: 'Cache-Control', value: VERSIONED_ASSET_CACHE }],
      })
    }
    return rules
  },
}

export default nextConfig
