import type { OdFolderChildren } from '../types'

import Link from 'next/link'
import { useClipboard } from 'use-clipboard-copy'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'next-i18next'

import { getBaseUrl } from '../utils/getBaseUrl'
import { humanFileSize, formatModifiedDateTime } from '../utils/fileDetails'
import { Downloading, Checkbox, ChildIcon, ChildName } from './FileListing'
import { getStoredToken } from '../utils/protectedRouteHandler'

const FolderListLayout = ({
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

      <div className="file-list-header" role="row">
        <span>{t('Name')}</span>
        <span>{t('Last Modified')}</span>
        <span>{t('Size')}</span>
        <span className="text-right">{t('Actions')}</span>
      </div>

      {folderChildren.map((c: OdFolderChildren) => {
        const itemPath = getItemPath(c.name)
        const fileUrl = `${getBaseUrl()}/api/raw/?path=${itemPath}${hashedToken ? `&odpt=${hashedToken}` : ''}`
        const selectedItem = Boolean(selected[c.id])

        return (
          <div className="file-list-row" key={c.id} role="row">
            <Link href={itemPath} className="file-list-name-cell" title={c.name}>
              <span className="dark:bg-green-900/35 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-2xl bg-green-50 text-green-800 dark:text-green-200">
                <ChildIcon child={c} />
              </span>
              <ChildName name={c.name} folder={Boolean(c.folder)} />
            </Link>

            <div className="file-list-date file-list-meta">{formatModifiedDateTime(c.lastModifiedDateTime)}</div>
            <div className="file-list-size file-list-meta">{humanFileSize(c.size)}</div>

            <div className="file-list-actions">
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
                  {c.name !== '.password' && (
                    <Checkbox
                      checked={selectedItem ? 2 : 0}
                      onChange={() => toggleItemSelected(c.id)}
                      title={t('Select file')}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        )
      })}
    </section>
  )
}

export default FolderListLayout
