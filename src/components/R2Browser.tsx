import { useEffect, useMemo, useState, FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import toast, { Toaster } from 'react-hot-toast'
import { useClipboard } from 'use-clipboard-copy'
import { useTranslation } from 'next-i18next'

import { getFileIcon } from '../utils/getFileIcon'
import { humanFileSize, formatModifiedDateTime } from '../utils/fileDetails'
import Loading from './Loading'

type R2Item = {
  type: 'folder' | 'file'
  name: string
  prefix?: string
  key?: string
  size?: number
  lastModified?: string | null
}

type R2Listing = {
  bucket: string
  prefix: string
  items: R2Item[]
  nextCursor: string | null
}

type AccessStatus = 'checking' | 'locked' | 'unlocked' | 'unconfigured' | 'unavailable'

const R2Browser = () => {
  const router = useRouter()
  const { t } = useTranslation()
  const clipboard = useClipboard()
  const [accessStatus, setAccessStatus] = useState<AccessStatus>('checking')
  const [password, setPassword] = useState('')
  const [accessError, setAccessError] = useState('')
  const [listing, setListing] = useState<R2Listing | null>(null)
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [search, setSearch] = useState('')

  const browserRoute = router.pathname === '/r2' ? '/r2' : '/'
  const requestedPrefix = typeof router.query.prefix === 'string' ? router.query.prefix : ''

  useEffect(() => {
    let mounted = true
    fetch('/api/r2/auth/')
      .then(async response => {
        if (!mounted) return
        if (response.status === 503) {
          setAccessStatus('unconfigured')
          return
        }
        if (!response.ok) {
          setAccessStatus('unavailable')
          return
        }
        const result = await response.json()
        setAccessStatus(result.authenticated ? 'unlocked' : 'locked')
      })
      .catch(() => mounted && setAccessStatus('unavailable'))
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    if (!router.isReady || accessStatus !== 'unlocked') return
    let mounted = true
    setLoading(true)
    setLoadError('')
    setListing(null)
    setSearch('')

    const params = new URLSearchParams({ prefix: requestedPrefix })
    fetch(`/api/r2/?${params.toString()}`)
      .then(async response => {
        if (!mounted) return
        if (response.status === 401) {
          setAccessStatus('locked')
          setAccessError(t('Your R2 session has expired. Please enter the password again.'))
          return
        }
        if (!response.ok) throw new Error('R2_LIST_FAILED')
        const result = (await response.json()) as R2Listing
        setListing(result)
      })
      .catch(() => mounted && setLoadError(t('Unable to load objects from R2.')))
      .finally(() => mounted && setLoading(false))

    return () => {
      mounted = false
    }
  }, [accessStatus, requestedPrefix, router.isReady, t])

  const visibleItems = useMemo(() => {
    if (!listing) return []
    const normalizedSearch = search.trim().toLocaleLowerCase()
    if (!normalizedSearch) return listing.items
    return listing.items.filter(item => item.name.toLocaleLowerCase().includes(normalizedSearch))
  }, [listing, search])

  const openPrefix = (prefix: string) => {
    if (!prefix) {
      router.push(browserRoute)
      return
    }
    router.push({ pathname: browserRoute, query: { prefix } })
  }

  const submitPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!password) return
    setAccessError('')
    setLoading(true)
    try {
      const response = await fetch('/api/r2/auth/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      const result = await response.json().catch(() => ({}))
      if (response.status === 503) {
        setAccessStatus('unconfigured')
        return
      }
      if (!response.ok || !result.authenticated) {
        setAccessError(
          response.status === 429
            ? t('Too many attempts. Try again later.')
            : response.status === 401
            ? t('Incorrect access password.')
            : t('R2 access could not be started.')
        )
        return
      }
      setPassword('')
      setListing(null)
      setAccessStatus('unlocked')
    } catch {
      setAccessError(t('R2 access could not be started.'))
    } finally {
      setLoading(false)
    }
  }

  const loadMore = async () => {
    if (!listing?.nextCursor || loadingMore) return
    setLoadingMore(true)
    setLoadError('')
    const params = new URLSearchParams({ prefix: listing.prefix, cursor: listing.nextCursor })
    try {
      const response = await fetch(`/api/r2/?${params.toString()}`)
      if (response.status === 401) {
        setAccessStatus('locked')
        setListing(null)
        setAccessError(t('Your R2 session has expired. Please enter the password again.'))
        return
      }
      if (!response.ok) throw new Error('R2_PAGE_FAILED')
      const nextPage = (await response.json()) as R2Listing
      setListing(previous => (previous ? { ...nextPage, items: [...previous.items, ...nextPage.items] } : nextPage))
    } catch {
      setLoadError(t('Unable to load objects from R2.'))
    } finally {
      setLoadingMore(false)
    }
  }

  const logout = async () => {
    try {
      await fetch('/api/r2/auth/', { method: 'DELETE' })
    } finally {
      setListing(null)
      setPassword('')
      setAccessStatus('locked')
      setAccessError('')
    }
  }

  const copyObjectPath = async (key: string) => {
    clipboard.copy(key)
    toast.success(t('Object path copied.'))
  }

  const prefixParts = (listing?.prefix ?? requestedPrefix).split('/').filter(Boolean)
  const currentFolder = prefixParts[prefixParts.length - 1] ?? t('R2 Browser')
  const breadcrumbs = prefixParts.map((part, index) => ({
    name: part,
    prefix: `${prefixParts.slice(0, index + 1).join('/')}/`,
    current: index === prefixParts.length - 1,
  }))

  return (
    <div className="workspace-page">
      <Toaster position="top-right" />
      <section className="workspace-hero r2-hero" aria-labelledby="r2-title">
        <div className="workspace-hero-copy">
          <div className="workspace-hero-kicker">Cloudflare R2 · S3</div>
          <h1 id="r2-title" className="workspace-hero-title">
            {t('R2 Browser')}
          </h1>
          <p className="r2-hero-description">{t('Read-only browser for Cloudflare R2 and S3-compatible buckets.')}</p>
        </div>
        <div className="workspace-hero-art" aria-hidden="true">
          <span className="hero-orbit hero-orbit-one" />
          <span className="hero-orbit hero-orbit-two" />
          <span className="hero-cloud-mark">
            <FontAwesomeIcon icon="cloud" />
          </span>
        </div>
      </section>

      {accessStatus === 'checking' && <Loading loadingText={t('Loading ...')} />}

      {accessStatus === 'unconfigured' && (
        <section className="surface-card r2-message-card" role="status">
          <span className="r2-message-icon">
            <FontAwesomeIcon icon="cloud" />
          </span>
          <div>
            <h2>{t('R2 is not configured.')}</h2>
            <p>
              {t(
                'Add the bucket, Object Read only credentials, and browser password as server-side environment variables. Credentials are never sent to your browser.'
              )}
            </p>
          </div>
        </section>
      )}

      {accessStatus === 'unavailable' && (
        <section className="surface-card r2-message-card" role="alert">
          <span className="r2-message-icon">
            <FontAwesomeIcon icon="exclamation-circle" />
          </span>
          <div>
            <h2>{t('R2 access could not be started.')}</h2>
            <button className="md3-button-tonal mt-4" onClick={() => window.location.reload()}>
              {t('Restart')}
            </button>
          </div>
        </section>
      )}

      {accessStatus === 'locked' && (
        <section className="surface-card r2-gate-card">
          <div className="r2-gate-icon">
            <FontAwesomeIcon icon="key" />
          </div>
          <h2>{t('Enter Password')}</h2>
          <p>{t('This R2 browser is password-protected and read-only.')}</p>
          <form className="r2-gate-form" onSubmit={submitPassword}>
            <label htmlFor="r2-access-password">{t('R2 access password')}</label>
            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                id="r2-access-password"
                className="md3-input min-w-0 flex-1"
                autoFocus
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={event => setPassword(event.target.value)}
              />
              <button className="md3-button-primary" type="submit" disabled={!password || loading}>
                {loading ? <span>{t('Loading ...')}</span> : <span>{t('Unlock R2')}</span>}
                <FontAwesomeIcon icon="arrow-right" />
              </button>
            </div>
            {accessError && (
              <p className="r2-error" role="alert">
                {accessError}
              </p>
            )}
          </form>
        </section>
      )}

      {accessStatus === 'unlocked' && (
        <>
          <nav className="workspace-toolbar r2-breadcrumb-toolbar" aria-label="R2 object path">
            <ol className="workspace-breadcrumb no-scrollbar inline-flex min-w-0 items-center gap-1 overflow-x-auto text-sm md:gap-2">
              <li className="flex-shrink-0">
                <Link href={browserRoute} className="rounded-full px-2 py-1 font-semibold">
                  R2
                </Link>
              </li>
              {breadcrumbs.map((crumb, index) => (
                <li key={`${crumb.prefix}-${index}`} className="flex flex-shrink-0 items-center">
                  <FontAwesomeIcon className="h-3 w-3 opacity-50" icon="angle-right" />
                  <button
                    className={`ml-1 rounded-full px-2 py-1 text-left hover:text-green-800 md:ml-2 ${
                      crumb.current ? 'pointer-events-none opacity-75' : ''
                    }`}
                    onClick={() => openPrefix(crumb.prefix)}
                    aria-current={crumb.current ? 'page' : undefined}
                  >
                    {crumb.name}
                  </button>
                </li>
              ))}
            </ol>
            <div className="r2-session-actions">
              <span className="r2-readonly-chip">
                <FontAwesomeIcon icon={['far', 'check-circle']} /> {t('Read only')}
              </span>
              <button
                className="navbar-link"
                onClick={logout}
                title={t('Log out of R2')}
                aria-label={t('Log out of R2')}
              >
                <FontAwesomeIcon icon="sign-out-alt" />
                <span className="hidden sm:inline">{t('Logout')}</span>
              </button>
            </div>
          </nav>

          <section className="file-panel" aria-label={t('R2 Browser')}>
            <div className="file-panel-header r2-file-panel-header">
              <div className="min-w-0">
                <div className="file-panel-count">{listing?.bucket ?? t('R2 Browser')}</div>
                <div className="r2-current-folder">{currentFolder}</div>
              </div>
              <div className="r2-search-wrap">
                <FontAwesomeIcon icon="search" className="opacity-60" />
                <input
                  type="search"
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                  placeholder={t('Search this folder')}
                  aria-label={t('Search this folder')}
                />
              </div>
            </div>

            {listing && listing.prefix && (
              <button
                className="r2-up-button"
                onClick={() =>
                  openPrefix(prefixParts.slice(0, -1).length ? `${prefixParts.slice(0, -1).join('/')}/` : '')
                }
              >
                <FontAwesomeIcon icon="arrow-left" /> {t('Up one level')}
              </button>
            )}

            {loading && !listing && <Loading loadingText={t('Loading ...')} />}
            {loadError && (
              <p className="r2-load-error" role="alert">
                {loadError}
              </p>
            )}

            {listing && !loading && (
              <>
                <div className="file-list-header r2-list-header" role="row">
                  <span>{t('Name')}</span>
                  <span>{t('Last Modified')}</span>
                  <span>{t('Size')}</span>
                  <span className="text-right">{t('Actions')}</span>
                </div>

                {visibleItems.length === 0 ? (
                  <div className="r2-empty-state">
                    <span className="r2-empty-icon">
                      <FontAwesomeIcon icon={['far', 'folder']} />
                    </span>
                    <span>{t('Nothing here.')}</span>
                  </div>
                ) : (
                  visibleItems.map(item => (
                    <div
                      className="file-list-row r2-object-row"
                      key={item.type === 'folder' ? item.prefix : item.key}
                      role="row"
                    >
                      {item.type === 'folder' ? (
                        <Link
                          href={{ pathname: browserRoute, query: { prefix: item.prefix } }}
                          className="file-list-name-cell"
                          title={item.name}
                        >
                          <span className="r2-object-icon r2-folder-icon">
                            <FontAwesomeIcon icon={['far', 'folder']} />
                          </span>
                          <span className="truncate">{item.name}</span>
                        </Link>
                      ) : (
                        <a
                          className="file-list-name-cell"
                          href={`/api/r2/download/?key=${encodeURIComponent(item.key ?? '')}`}
                          title={item.name}
                        >
                          <span className="r2-object-icon">
                            <FontAwesomeIcon icon={getFileIcon(item.name)} />
                          </span>
                          <span className="truncate">{item.name}</span>
                        </a>
                      )}

                      <div className="file-list-date file-list-meta">
                        {item.lastModified ? formatModifiedDateTime(item.lastModified) : '—'}
                      </div>
                      <div className="file-list-size file-list-meta">
                        {item.type === 'file' ? humanFileSize(item.size ?? 0) : '—'}
                      </div>
                      <div className="file-list-actions">
                        {item.type === 'file' && (
                          <>
                            <button
                              className="md3-icon-button"
                              title={t('Copy object path')}
                              aria-label={t('Copy object path')}
                              onClick={() => copyObjectPath(item.key ?? '')}
                            >
                              <FontAwesomeIcon icon={['far', 'copy']} />
                            </button>
                            <a
                              className="md3-icon-button"
                              href={`/api/r2/download/?key=${encodeURIComponent(item.key ?? '')}`}
                              title={t('Download file')}
                              aria-label={t('Download file')}
                            >
                              <FontAwesomeIcon icon={['far', 'arrow-alt-circle-down']} />
                            </a>
                          </>
                        )}
                      </div>
                    </div>
                  ))
                )}

                {listing.nextCursor && (
                  <button className="pagination-button" onClick={loadMore} disabled={loadingMore}>
                    {loadingMore ? t('Loading ...') : t('Load more')}
                    {loadingMore ? (
                      <span className="r2-inline-spinner" />
                    ) : (
                      <FontAwesomeIcon icon="chevron-circle-down" />
                    )}
                  </button>
                )}
              </>
            )}
          </section>
          <p className="r2-security-note">
            <FontAwesomeIcon icon="key" />
            <span>{t('This R2 browser is password-protected and read-only.')}</span>
          </p>
        </>
      )}
    </div>
  )
}

export default R2Browser
