import type { NextApiRequest, NextApiResponse } from 'next'
import { cleanPath, publicUrlForPath } from '../../utils/r2Compat'
import { authorizeR2Path, getR2RequestToken, setR2AuthCacheHeaders } from '../../utils/r2Auth'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD')
    return res.status(405).json({ error: 'Method not allowed.' })
  }
  const size = req.query.size ?? 'medium'
  if (size !== 'large' && size !== 'medium' && size !== 'small') return res.status(400).json({ error: 'Invalid size.' })
  if (req.query.path !== undefined && typeof req.query.path !== 'string') return res.status(400).json({ error: 'Path query invalid.' })
  const path = cleanPath(req.query.path ?? '')
  if (!path) return res.status(404).json({ error: 'No thumbnail.' })

  const token = getR2RequestToken(req)
  const authorization = await authorizeR2Path(path, token)
  setR2AuthCacheHeaders(res, authorization.protected, token)
  if (!authorization.allowed) {
    return res.status(authorization.status ?? 404).json({ error: authorization.status === 401 ? 'Password required.' : 'Object not found.' })
  }

  const target = publicUrlForPath(path)
  return res.redirect(307, token ? `${target}&odpt=${encodeURIComponent(token)}` : target)
}
