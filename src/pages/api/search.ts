import type { NextApiRequest, NextApiResponse } from 'next'
import { listAllObjectsFully, itemForFile } from '../../utils/r2Compat'
import { setPublicReadHeaders } from '../../utils/r2Server'
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  setPublicReadHeaders(res)
  const q = typeof req.query.q === 'string' ? req.query.q.toLowerCase() : ''
  if (!q) return res.status(200).json([])
  try {
    const { config, objects } = await listAllObjectsFully('')
    const results = objects
      .filter(o => o.Key && !o.Key.endsWith('/') && o.Key.slice(config.rootPrefix.length).toLowerCase().includes(q))
      .map(o => {
        const item = itemForFile(o.Key!, config.rootPrefix, o.Size ?? 0, o.LastModified)
        const relative = o.Key!.slice(config.rootPrefix.length)
        const parent = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : ''
        return {
          ...item,
          path: `/${relative.split('/').map(encodeURIComponent).join('/')}`,
          parentReference: { id: parent, name: parent.split('/').pop() || '', path: `drive/root:/${parent}` },
        }
      })
    return res.status(200).json(results)
  } catch { return res.status(502).json({ error: 'Could not search the public file directory.' }) }
}
