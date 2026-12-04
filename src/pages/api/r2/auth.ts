import type { NextApiRequest, NextApiResponse } from 'next'

import {
  clearR2Session,
  createR2Session,
  getR2ServerConfig,
  hasValidR2Session,
  sameSecret,
} from '../../../utils/r2Server'

const failedAttempts = new Map<string, { count: number; resetAt: number }>()
const MAX_FAILED_ATTEMPTS = 6
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000

function getClientIp(req: NextApiRequest): string {
  const forwarded = req.headers['x-forwarded-for']
  return (typeof forwarded === 'string' ? forwarded.split(',')[0] : req.socket.remoteAddress) || 'unknown'
}

function isRateLimited(ip: string): boolean {
  const now = Date.now()
  failedAttempts.forEach((value, key) => {
    if (value.resetAt <= now) failedAttempts.delete(key)
  })
  return (failedAttempts.get(ip)?.count ?? 0) >= MAX_FAILED_ATTEMPTS
}

function recordFailure(ip: string) {
  const now = Date.now()
  const previous = failedAttempts.get(ip)
  if (!previous || previous.resetAt <= now) {
    failedAttempts.set(ip, { count: 1, resetAt: now + ATTEMPT_WINDOW_MS })
    return
  }
  previous.count += 1
  if (failedAttempts.size > 1000) failedAttempts.delete(failedAttempts.keys().next().value as string)
}

export const config = {
  api: {
    bodyParser: { sizeLimit: '8kb' },
  },
}

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('Vary', 'Cookie')

  if (!['GET', 'POST', 'DELETE'].includes(req.method ?? '')) {
    res.setHeader('Allow', 'GET, POST, DELETE')
    res.status(405).json({ error: 'Method not allowed.' })
    return
  }

  let config
  try {
    config = getR2ServerConfig()
  } catch {
    res.status(503).json({ error: 'R2 is not configured.' })
    return
  }

  if (req.method === 'GET') {
    const authenticated = hasValidR2Session(req, config.sessionSecret)
    res.status(200).json({ authenticated, ...(authenticated ? { bucket: config.bucket } : {}) })
    return
  }

  if (req.method === 'DELETE') {
    clearR2Session(req, res)
    res.status(200).json({ authenticated: false })
    return
  }

  const ip = getClientIp(req)
  if (isRateLimited(ip)) {
    res.status(429).json({ error: 'Too many attempts. Try again later.' })
    return
  }

  const password = typeof req.body?.password === 'string' ? req.body.password : ''
  if (!password || password.length > 1024 || !sameSecret(password, config.browserPassword)) {
    recordFailure(ip)
    res.status(401).json({ error: 'Incorrect access password.' })
    return
  }

  failedAttempts.delete(ip)
  createR2Session(req, res, config.sessionSecret)
  res.status(200).json({ authenticated: true })
}
