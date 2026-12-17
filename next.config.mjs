// Static 3D assets (GLB models, landing stills, Draco decoder). Their URLs carry no
// content hash, so they cannot be "immutable": a day of cache with a week of
// stale-while-revalidate means a returning player never waits on them, and a
// changed file still reaches everyone within a day.
const STATIC_ASSET_CACHE = 'public, max-age=86400, stale-while-revalidate=604800'

const nextConfig = {
  reactStrictMode: true,
  turbopack: {
    root: process.cwd(),
  },
  experimental: {
    webpackBuildWorker: false,
  },
  async headers() {
    return ['/models/:path*', '/landing/:path*', '/draco/:path*'].map(source => ({
      source,
      headers: [{ key: 'Cache-Control', value: STATIC_ASSET_CACHE }],
    }))
  },
}

export default nextConfig
