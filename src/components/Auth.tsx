import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import Image from 'next/image'
import { useRouter } from 'next/router'
import { FC, useState } from 'react'
import { useTranslation } from 'next-i18next'
import { matchProtectedRoute } from '../utils/protectedRouteHandler'
import useLocalStorage from '../utils/useLocalStorage'

const Auth: FC<{ redirect: string; mode?: 'password' | 'github_owner' }> = ({ redirect, mode = 'password' }) => {
  const authTokenPath = matchProtectedRoute(redirect)
  const router = useRouter()
  const [token, setToken] = useState('')
  const [, setPersistedToken] = useLocalStorage(authTokenPath, '')
  const { t } = useTranslation()

  if (mode === 'github_owner') {
    const returnTo = router.asPath && router.asPath.startsWith('/') && !router.asPath.startsWith('//') ? router.asPath : '/'
    const loginUrl = `/mcp/oauth/web/login?returnTo=${encodeURIComponent(returnTo)}`
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center rounded-2xl border border-gray-200/80 bg-white px-7 py-8 text-center shadow-sm dark:border-gray-700/80 dark:bg-gray-900 md:my-12">
        <div className="mb-5 h-16 w-16 overflow-hidden rounded-2xl shadow-sm ring-1 ring-black/5">
          <Image src={'/icons/128.png'} alt="Dock" width={64} height={64} priority />
        </div>
        <div className="text-lg font-semibold tracking-tight text-gray-900 dark:text-gray-100">需要所有者验证</div>
        <p className="mt-2 text-sm leading-relaxed text-gray-500 dark:text-gray-400">
          此目录受 folder.yaml 访问控制保护，仅限仓库所有者通过 GitHub OAuth 登录后查看或读取。
        </p>
        <a
          href={loginUrl}
          className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-full bg-gray-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-gray-400 dark:bg-white dark:text-gray-900 dark:hover:bg-gray-200"
        >
          <FontAwesomeIcon icon={['fab', 'github']} className="h-4 w-4" />
          <span>使用GitHub继续</span>
        </a>
        <button
          type="button"
          onClick={() => router.push('/')}
          className="mt-3 inline-flex w-full items-center justify-center rounded-full border border-gray-300 bg-transparent px-5 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-gray-300 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
        >
          返回公开目录
        </button>
      </div>
    )
  }

  const submit = () => {
    setPersistedToken(token)
    router.reload()
  }

  return (
    <div className="mx-auto flex max-w-sm flex-col space-y-4 md:my-10">
      <div className="mx-auto w-3/4 md:w-5/6">
        <Image src={'/images/fabulous-wapmire-weekdays.png'} alt="authenticate" width={912} height={912} priority />
      </div>
      <div className="text-lg font-bold text-gray-900 dark:text-gray-100">{t('Enter Password')}</div>
      <p className="text-sm font-medium text-gray-500">
        {t('This route (the folder itself and the files inside) is password protected. ') +
          t('If you know the password, please enter it below.')}
      </p>
      <div className="flex items-center space-x-2">
        <input
          className="flex-1 rounded border border-gray-600/10 p-2 font-mono focus:outline-none focus:ring focus:ring-blue-300 dark:bg-gray-600 dark:text-white dark:focus:ring-blue-700"
          autoFocus
          type="password"
          placeholder="************"
          value={token}
          onChange={event => setToken(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') submit()
          }}
        />
        <button
          type="button"
          className="rounded bg-blue-600 px-4 py-2 text-white hover:bg-blue-500 focus:outline-none focus:ring focus:ring-blue-400"
          onClick={submit}
          aria-label={t('Enter Password')}
        >
          <FontAwesomeIcon icon="arrow-right" />
        </button>
      </div>
    </div>
  )
}

export default Auth
