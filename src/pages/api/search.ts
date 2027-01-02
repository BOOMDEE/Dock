import type { NextApiRequest, NextApiResponse } from 'next'
import { listAllObjectsFully, itemForFile, getVirtualPathForSource, loadFolderManifest, headManifestSource } from '../../utils/r2Compat'
import { authorizeR2Path, isVisibleToSearch, setR2AuthCacheHeaders } from '../../utils/r2Auth'
import { getConfiguredProtectedRoutes } from '../../utils/protectedRouteHandler'
import { isOwnerAuthenticated } from '../../utils/ownerSession'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  const tokenHeader = req.headers['od-protected-tokens']
  const bodyTokens = req.method === 'POST' ? req.body?.protectedTokens : undefined
  const hasTokenPayload =
    typeof tokenHeader === 'string' || (bodyTokens !== null && typeof bodyTokens === 'object' && !Array.isArray(bodyTokens))
  const isOwner = isOwnerAuthenticated(req)
  setR2AuthCacheHeaders(res, hasTokenPayload || isOwner, null, req)
  const bodyQuery = req.method === 'POST' ? req.body?.q : undefined
  const query = typeof bodyQuery === 'string' ? bodyQuery : req.query.q
  const q = typeof query === 'string' ? query.toLowerCase().slice(0, 200) : ''
  if (!q) return res.status(200).json([])
  try {
    const suppliedTokens: Record<string, string> = {}
    let parsedTokens: unknown = bodyTokens
    if (typeof tokenHeader === 'string' && tokenHeader.length <= 8192) {
      try {
        parsedTokens = JSON.parse(decodeURIComponent(tokenHeader))
      } catch {
        // Invalid token lists simply leave protected objects hidden from search.
      }
    }
    if (parsedTokens && typeof parsedTokens === 'object' && !Array.isArray(parsedTokens)) {
      for (const [route, token] of Object.entries(parsedTokens)) {
        if (typeof token === 'string' && /^[a-f0-9]{64}$/i.test(token)) suppliedTokens[route] = token
      }
    }

    const authorizedRoutes: string[] = []
    for (const route of getConfiguredProtectedRoutes()) {
      const token = suppliedTokens[route]
      if (!token) continue
      const authorization = await authorizeR2Path(route, token, { req, isOwner })
      if (authorization.allowed) authorizedRoutes.push(route)
    }

    const { config, objects } = await listAllObjectsFully('')
    const manifest = await loadFolderManifest(config)
    const results = new Map<string, ReturnType<typeof itemForFile> & { path: string; parentReference: { id: string; name: string; path: string } }>()

    for (const object of objects) {
      if (!object.Key || object.Key.endsWith('/')) continue
      const physicalPath = object.Key.slice(config.rootPrefix.length)
      if (manifest.virtualToSource.has(physicalPath)) continue
      const relative = getVirtualPathForSource(manifest, physicalPath)
      if (!relative || !isVisibleToSearch(relative, authorizedRoutes, { manifest, isOwner }) || !relative.toLowerCase().includes(q)) continue
      const file = itemForFile(object.Key, config.rootPrefix, object.Size ?? 0, object.LastModified, relative)
      const parent = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : ''
      results.set(relative, {
        ...file,
        path: `/${relative.split('/').map(encodeURIComponent).join('/')}`,
        parentReference: { id: parent, name: parent.split('/').pop() || '', path: `drive/root:/${parent}` },
      })
    }

    for (const entry of manifest.entries) {
      const relative = entry.virtualPath
      if (results.has(relative) || !isVisibleToSearch(relative, authorizedRoutes, { manifest, isOwner }) || !relative.toLowerCase().includes(q)) continue
      try {
        const { key, object } = await headManifestSource(entry.fileName, manifest, config)
        const parent = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : ''
        results.set(relative, {
          ...itemForFile(key, config.rootPrefix, object.ContentLength ?? 0, object.LastModified, relative),
          path: `/${relative.split('/').map(encodeURIComponent).join('/')}`,
          parentReference: { id: parent, name: parent.split('/').pop() || '', path: `drive/root:/${parent}` },
        })
      } catch {
        // Stale mappings are hidden, matching directory listing behavior.
      }
    }

    return res.status(200).json(Array.from(results.values()))
  } catch {
    return res.status(502).json({ error: 'Could not search the public file directory.' })
  }
}
