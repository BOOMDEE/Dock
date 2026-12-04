import type { OdFolderChildren } from '../types'

import Link from 'next/link'
import { useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useClipboard } from 'use-clipboard-copy'
import { useTranslation } from 'next-i18next'

import { getBaseUrl } from '../utils/getBaseUrl'
import { formatModifiedDateTime } from '../utils/fileDetails'
import { Checkbox, ChildIcon, ChildName, Downloading } from './FileListing'
import { getStoredToken } from '../utils/protectedRouteHandler'

const GridItem = ({ c, path }: { c: OdFolderChildren; path: string }) => {
  const hashedToken = getStoredToken(path)
  const thumbnailUrl =
    'folder' in c ? null : `/api/thumbnail/?path=${path}&size=medium${hashedToken ? `&odpt=${hashedToken}` : ''}`
  const [brokenThumbnail, setBrokenThumbnail] = useState(false)

  return (
    <>
      <div className="file-grid-media">
        {thumbnailUrl && !brokenThumbnail ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumbnailUrl} alt={c.name} onError={() => setBrokenThumbnail(true)} loading="lazy" />
        ) : (
          <>
            <span className="file-grid-fallback-icon">
              <ChildIcon child={c} />
            </span>
            {c.folder && <span className="file-grid-child-count">{c.folder.childCount}</span>}
          </>
        )}
      </div>
      <div className="file-grid-name-row">
        <span className="flex w-5 flex-shrink-0 justify-center text-sm text-green-800 dark:text-green-300">
          <ChildIcon child={c} />
        </span>
        <ChildName name={c.name} folder={Boolean(c.folder)} />
      </div>
      <div className="file-grid-date">{formatModifiedDateTime(c.lastModifiedDateTime)}</div>
    </>
  )
}

const FolderGridLayout = ({
  path,
  folderChildren,
  selected,
  toggleItemSelected,
  totalSelected,
  toggleTotalSelected,
  totalGenerating,
  handleSelectedDownload,
  folderGenerating,
  handleSelectedPermalink,
  handleFolderDownload,
  toast,
}) => {
  const clipboard = useClipboard()
  const hashedToken = getStoredToken(path)
  const { t } = useTranslation()
  const getItemPath = (name: string) => `${path === '/' ? '' : path}/${encodeURIComponent(name)}`

  return (
    <section className="file-panel" aria-label={t('Files')}>
      <div className="file-panel-header">
        <div className="file-panel-count">{t('{{count}} item(s)', { count: folderChildren.length })}</div>
        <div className="file-panel-actions">
          <Checkbox
            checked={totalSelected}
            onChange={toggleTotalSelected}
            indeterminate={true}
            title={t('Select all files')}
          />
          <button
            type="button"
            title={t('Copy selected files permalink')}
            aria-label={t('Copy selected files permalink')}
            className="md3-icon-button"
            disabled={totalSelected === 0}
            onClick={() => {
              clipboard.copy(handleSelectedPermalink(getBaseUrl()))
              toast.success(t('Copied selected files permalink.'))
            }}
          >
            <FontAwesomeIcon icon={['far', 'copy']} />
          </button>
          {totalGenerating ? (
            <Downloading title={t('Downloading selected files, refresh page to cancel')} style="px-2 py-2" />
          ) : (
            <button
              type="button"
              title={t('Download selected files')}
              aria-label={t('Download selected files')}
              className="md3-icon-button"
              disabled={totalSelected === 0}
              onClick={handleSelectedDownload}
            >
              <FontAwesomeIcon icon={['far', 'arrow-alt-circle-down']} />
            </button>
          )}
        </div>
      </div>

      <div className="file-grid">
        {folderChildren.map((c: OdFolderChildren) => {
          const itemPath = getItemPath(c.name)
          const selectedItem = Boolean(selected[c.id])
          const fileUrl = `${getBaseUrl()}/api/raw/?path=${itemPath}${hashedToken ? `&odpt=${hashedToken}` : ''}`

          return (
            <article key={c.id} className={`file-grid-card ${selectedItem ? 'is-selected' : ''}`}>
              <div className="file-grid-select">
                {!c.folder && c.name !== '.password' && (
                  <Checkbox
                    checked={selectedItem ? 2 : 0}
                    onChange={() => toggleItemSelected(c.id)}
                    title={t('Select file')}
                  />
                )}
              </div>

              <div className="file-grid-actions">
                {c.folder ? (
                  <>
                    <button
                      type="button"
                      title={t('Copy folder permalink')}
                      aria-label={t('Copy folder permalink')}
                      className="md3-icon-button"
                      onClick={() => {
                        clipboard.copy(`${getBaseUrl()}${itemPath}`)
                        toast.success(t('Copied folder permalink.'))
                      }}
                    >
                      <FontAwesomeIcon icon={['far', 'copy']} />
                    </button>
                    {folderGenerating[c.id] ? (
                      <Downloading title={t('Downloading folder, refresh page to cancel')} style="px-2 py-2" />
                    ) : (
                      <button
                        type="button"
                        title={t('Download folder')}
                        aria-label={t('Download folder')}
                        className="md3-icon-button"
                        onClick={() => handleFolderDownload(itemPath, c.id, c.name)()}
                      >
                        <FontAwesomeIcon icon={['far', 'arrow-alt-circle-down']} />
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      title={t('Copy raw file permalink')}
                      aria-label={t('Copy raw file permalink')}
                      className="md3-icon-button"
                      onClick={() => {
                        clipboard.copy(fileUrl)
                        toast.success(t('Copied raw file permalink.'))
                      }}
                    >
                      <FontAwesomeIcon icon={['far', 'copy']} />
                    </button>
                    <a
                      className="md3-icon-button"
                      href={fileUrl}
                      title={t('Download file')}
                      aria-label={t('Download file')}
                    >
                      <FontAwesomeIcon icon={['far', 'arrow-alt-circle-down']} />
                    </a>
                  </>
                )}
              </div>

              <Link href={itemPath} className="file-grid-link" title={c.name}>
                <GridItem c={c} path={itemPath} />
              </Link>
            </article>
          )
        })}
      </div>
    </section>
  )
}

export default FolderGridLayout
