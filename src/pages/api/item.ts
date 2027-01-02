import type { NextApiRequest, NextApiResponse } from 'next'
import { cleanPath, headObjectForPath, itemForFile } from '../../utils/r2Compat'
import { authErrorBody, authorizeR2Path, getR2RequestToken, setR2AuthCacheHeaders } from '../../utils/r2Auth'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  const id = typeof req.query.id === 'string' ? cleanPath(req.query.id) : ''
  if (!id) return res.status(404).json({ error: 'Not found.' })

  const token = getR2RequestToken(req)
  const authorization = await authorizeR2Path(id, token, { req })
  setR2AuthCacheHeaders(res, authorization.protected, token, req)
  if (!authorization.allowed) {
    return res.status(authorization.authRequired === 'github_owner' ? 401 : 404).json(authErrorBody(authorization))
  }

  try {
    const { config, key, object, displayPath } = await headObjectForPath(id)
    const file = itemForFile(key, config.rootPrefix, object.ContentLength ?? 0, object.LastModified, displayPath)
    const parent = displayPath.includes('/') ? displayPath.slice(0, displayPath.lastIndexOf('/')) : ''
    return res.status(200).json({
      ...file,
      parentReference: { id: parent, name: parent.split('/').pop() || '', path: `drive/root:/${parent}` },
    })
  } catch {
    return res.status(404).json({ error: 'Not found.' })
  }
}
