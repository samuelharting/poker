/**
 * Content versions of the 3D files under public/models, computed by
 * next.config.mjs (a short hash of each file's bytes) and inlined at build time
 * as NEXT_PUBLIC_MODEL_VERSIONS. A URL carrying `?v=<hash>` is served with an
 * immutable year-long cache (next.config.mjs headers), so a returning player
 * never even revalidates it; a changed file gets a new hash and a new URL.
 *
 * Without the variable (tests, tools) paths are returned as they are.
 */
const MODEL_VERSIONS: Readonly<Record<string, string>> = (() => {
  try {
    return JSON.parse(process.env.NEXT_PUBLIC_MODEL_VERSIONS ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
})()

/** `/models/dog/dog.glb` -> `/models/dog/dog.glb?v=1a2b3c4d5e` when its version is known. */
export function versionedAssetUrl(path: string): string {
  const version = MODEL_VERSIONS[path]
  return version ? `${path}?v=${version}` : path
}
