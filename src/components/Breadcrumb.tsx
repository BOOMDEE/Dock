import type { ParsedUrlQuery } from 'querystring'

import Link from 'next/link'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'next-i18next'

const HomeCrumb = () => {
  const { t } = useTranslation()

  return (
    <Link href="/" className="flex items-center rounded-full px-2 py-1 font-semibold">
      <FontAwesomeIcon className="h-3 w-3" icon={['far', 'flag']} />
      <span className="ml-2">{t('Home')}</span>
    </Link>
  )
}

const Breadcrumb: React.FC<{ query?: ParsedUrlQuery }> = ({ query }) => {
  if (query) {
    const { path } = query
    if (Array.isArray(path)) {
      // Reverse the path so the current folder remains visible in the horizontal scroll area.
      return (
        <ol className="workspace-breadcrumb no-scrollbar inline-flex min-w-0 flex-row-reverse items-center gap-1 overflow-x-auto text-sm md:gap-2">
          {path
            .slice(0)
            .reverse()
            .map((p: string, i: number) => (
              <li key={i} className="flex flex-shrink-0 items-center">
                <FontAwesomeIcon className="h-3 w-3 opacity-50" icon="angle-right" />
                <Link
                  href={`/${path
                    .slice(0, path.length - i)
                    .map(p => encodeURIComponent(p))
                    .join('/')}`}
                  className={`ml-1 rounded-full px-2 py-1 md:ml-2 ${i === 0 ? 'pointer-events-none opacity-75' : ''}`}
                  aria-current={i === 0 ? 'page' : undefined}
                >
                  {p}
                </Link>
              </li>
            ))}
          <li className="flex-shrink-0">
            <HomeCrumb />
          </li>
        </ol>
      )
    }
  }

  return (
    <div className="workspace-breadcrumb">
      <HomeCrumb />
    </div>
  )
}

export default Breadcrumb
