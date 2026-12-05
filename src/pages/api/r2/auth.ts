import type { NextApiRequest, NextApiResponse } from 'next'

import { getR2ServerConfig } from '../../../utils/r2Server'

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30')

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    res.status(405).json({ error: 'Method not allowed.' })
    return
  }

  try {
    getR2ServerConfig()
    res.status(200).json({ publicReadOnly: true })
  } catch {
    res.status(503).json({ error: 'File browsing is not configured.' })
  }
}
