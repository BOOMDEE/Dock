import type { NextApiRequest, NextApiResponse } from 'next'
import { listAllObjectsFully, itemForFile } from '../../utils/r2Compat'
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = typeof req.query.id === 'string' ? req.query.id : ''
  try {
    const { config, objects } = await listAllObjectsFully('')
    const item = objects.find(o => o.Key?.slice(config.rootPrefix.length) === id)
    if (!item?.Key) return res.status(404).json({ error: 'Not found.' })
    const file = itemForFile(item.Key, config.rootPrefix, item.Size ?? 0, item.LastModified)
    const relative = item.Key.slice(config.rootPrefix.length)
    const parent = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : ''
    return res.status(200).json({
      ...file,
      parentReference: { id: parent, name: parent.split('/').pop() || '', path: `drive/root:/${parent}` },
    })
  } catch { return res.status(404).json({ error: 'Not found.' }) }
}
