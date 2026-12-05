import type { NextApiRequest, NextApiResponse } from 'next'
import { listAllObjects, itemForFile } from '../../utils/r2Compat'
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = typeof req.query.id === 'string' ? req.query.id : ''
  try { const { config, objects } = await listAllObjects(''); const item = objects.find(o => o.Key?.slice(config.rootPrefix.length) === id); if (!item?.Key) return res.status(404).json({ error: 'Not found.' }); return res.status(200).json({ file: itemForFile(item.Key, config.rootPrefix, item.Size ?? 0, item.LastModified) }) } catch { return res.status(404).json({ error: 'Not found.' }) }
}
