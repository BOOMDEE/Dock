import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import toast, { Toaster } from 'react-hot-toast'
import { useClipboard } from 'use-clipboard-copy'
import { useTranslation } from 'next-i18next'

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
  prefix: string
  items: R2Item[]
  nextCursor: string | null
}

type PageStatus = 'checking' | 'ready' | 'unconfigured' | 'unavailable'

const R2Browser = () => {
  const router = useRouter()
  const { t } = useTranslation()
  const clipboard = useClipboard()
  const [pageStatus, setPageStatus] = useState<PageStatus>('checking')
  const [listing, setListing] = useState<R2Listing | null>(null)
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [search, setSearch] = useState('')

  const browserRoute = router.pathname === '/r2' ? '/r2' : '/'
  const requestedPrefix = typeof router.query.prefix === 'string' ? router.query.prefix : ''

  useEffect(() => {
    if (!router.isReady) return

    let mounted = true
    setPageStatus('checking')
    setLoading(true)
    setLoadError('')
    setListing(null)
    setSearch('')

    const params = new URLSearchParams({ prefix: requestedPrefix })
    fetch(`/api/r2/?${params.toString()}`)
      .then(async response => {
        if (!mounted) return
        if (response.status === 503) {
          setPageStatus('unconfigured')
          return
        }
        if (!response.ok) throw new Error('FILE_LIST_FAILED')
        const result = (await response.json()) as R2Listing
        if (mounted) {
          setListing(result)
          setPageStatus('ready')
        }
      })
      .catch(() => {
        if (!mounted) return
        setPageStatus('unavailable')
        setLoadError(t('Unable to load files.'))
      })
      .finally(() => mounted && setLoading(false))

    return () => {
      mounted = false
    }
  }, [requestedPrefix, router.isReady, t])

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

  const loadMore = async () => {
    if (!listing?.nextCursor || loadingMore) return
    setLoadingMore(true)
    setLoadError('')
    const params = new URLSearchParams({ prefix: listing.prefix, cursor: listing.nextCursor })
    try {
      const response = await fetch(`/api/r2/?${params.toString()}`)
      if (!response.ok) throw new Error('FILE_PAGE_FAILED')
      const nextPage = (await response.json()) as R2Listing
      setListing(previous => (previous ? { ...nextPage, items: [...previous.items, ...nextPage.items] } : nextPage))
    } catch {
      setLoadError(t('Unable to load more files.'))
    } finally {
      setLoadingMore(false)
    }
  }

  const copyObjectPath = async (key: string) => {
    clipboard.copy(key)
    toast.success(t('File path copied.'))
  }

  const prefixParts = (listing?.prefix ?? requestedPrefix).split('/').filter(Boolean)
  const currentFolder = prefixParts[prefixParts.length - 1] ?? 'Dock'
  const breadcrumbs = prefixParts.map((part, index) => ({
    name: part,
    prefix: `${prefixParts.slice(0, index + 1).join('/')}/`,
    current: index === prefixParts.length - 1,
  }))

  return (
    <div className="workspace-page">
      <Toaster position="top-right" />

      <header className="workspace-hero r2-hero">
        <div className="workspace-hero-copy">
          <span className="workspace-hero-kicker">{t('Public directory')}</span>
          <h1 className="workspace-hero-title">Dock</h1>
          <p className="r2-hero-description">{t('Browse and download the files shared here.')}</p>
        </div>
        <div className="workspace-hero-art" aria-hidden="true">
          <span className="hero-orbit hero-orbit-one" />
          <span className="hero-orbit hero-orbit-two" />
          <span className="hero-cloud-mark">
            <FontAwesomeIcon icon="cloud" />
          </span>
        </div>
      </header>

      {pageStatus === 'checking' && <Loading loadingText={t('Loading ...')} />}

      {pageStatus === 'unconfigured' && (
        <section className="surface-card r2-message-card" role="status">
          <span className="r2-message-icon">
            <FontAwesomeIcon icon={['far', 'file']} />
          </span>
          <div>
            <h2>{t('The file directory is not available yet.')}</h2>
          </div>
        </section>
      )}

      {pageStatus === 'unavailable' && (
        <section className="surface-card r2-message-card" role="alert">
          <span className="r2-message-icon">
            <FontAwesomeIcon icon="exclamation-circle" />
          </span>
          <div>
            <h2>{t('Could not load the public directory.')}</h2>
            <button className="md3-button-tonal mt-4" onClick={() => window.location.reload()}>
              {t('Try again')}
            </button>
          </div>
        </section>
      )}

      {pageStatus === 'ready' && listing && (
        <>
          <nav className="workspace-toolbar r2-breadcrumb-toolbar" aria-label={t('File path')}>
            <ol className="workspace-breadcrumb no-scrollbar inline-flex min-w-0 items-center gap-1 overflow-x-auto text-sm md:gap-2">
              <li className="flex-shrink-0">
                <Link href={browserRoute} className="rounded-full px-2 py-1 font-semibold">
                  Dock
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
            <span className="r2-readonly-chip">
              <FontAwesomeIcon icon={['far', 'check-circle']} /> {t('Public · read only')}
            </span>
          </nav>

          <section className="file-panel" aria-label={t('Files')}>
            <div className="file-panel-header r2-file-panel-header">
              <div className="min-w-0">
                <div className="file-panel-count">{t('Files')}</div>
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

            {listing.prefix && (
              <button
                className="r2-up-button"
                onClick={() => openPrefix(prefixParts.slice(0, -1).length ? `${prefixParts.slice(0, -1).join('/')}/` : '')}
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

            {!loading && (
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
                            <FontAwesomeIcon icon={['far', 'file']} />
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
                              title={t('Copy file path')}
                              aria-label={t('Copy file path')}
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
            <FontAwesomeIcon icon={['far', 'check-circle']} />
            <span>{t('Files listed here are publicly readable.')}</span>
          </p>
        </>
      )}
    </div>
  )
}

export default R2Browser
