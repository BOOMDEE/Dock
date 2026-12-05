import type { NextApiRequest, NextApiResponse } from 'next'
import { listAllObjects, itemForFile } from '../../utils/r2Compat'
import { setPublicReadHeaders } from '../../utils/r2Server'
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  setPublicReadHeaders(res)
  const q = typeof req.query.q === 'string' ? req.query.q.toLowerCase() : ''
  if (!q) return res.status(200).json([])
  try { const { config, objects } = await listAllObjects(''); return res.status(200).json(objects.filter(o => o.Key && o.Key.slice(config.rootPrefix.length).toLowerCase().includes(q)).map(o => itemForFile(o.Key!, config.rootPrefix, o.Size ?? 0, o.LastModified))) } catch { return res.status(502).json({ error: 'Could not search the public file directory.' }) }
}
