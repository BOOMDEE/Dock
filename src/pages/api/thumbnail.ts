import type { NextApiRequest, NextApiResponse } from 'next'
import { cleanPath, publicUrlForPath } from '../../utils/r2Compat'
import { setPublicReadHeaders } from '../../utils/r2Server'
export default async function handler(req: NextApiRequest, res: NextApiResponse) { setPublicReadHeaders(res); const path = cleanPath(req.query.path ?? ''); if (!path) return res.status(404).json({ error: 'No thumbnail.' }); res.redirect(307, publicUrlForPath(path)) }
