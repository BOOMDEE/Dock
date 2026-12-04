import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

import Image from 'next/image'
import { useRouter } from 'next/router'
import { FC, useState } from 'react'
import { useTranslation } from 'next-i18next'

import { matchProtectedRoute } from '../utils/protectedRouteHandler'
import useLocalStorage from '../utils/useLocalStorage'

const Auth: FC<{ redirect: string }> = ({ redirect }) => {
  const authTokenPath = matchProtectedRoute(redirect)
  const router = useRouter()
  const [token, setToken] = useState('')
  const [_, setPersistedToken] = useLocalStorage(authTokenPath, '')
  const { t } = useTranslation()

  const submitToken = () => {
    setPersistedToken(token)
    router.reload()
  }

  return (
    <section className="surface-card mx-auto my-6 flex max-w-xl flex-col gap-4 p-5 sm:my-10 sm:p-8">
      <div className="mx-auto w-40 sm:w-48">
        <Image src="/images/fabulous-wapmire-weekdays.png" alt="authenticate" width={912} height={912} priority />
      </div>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-100">{t('Enter Password')}</h1>
        <p className="mt-2 text-sm leading-6 text-gray-600 dark:text-gray-300">
          {t('This route (the folder itself and the files inside) is password protected. ') +
            t('If you know the password, please enter it below.')}
        </p>
      </div>

      <form
        className="flex flex-col gap-3 sm:flex-row"
        onSubmit={e => {
          e.preventDefault()
          submitToken()
        }}
      >
        <input
          className="md3-input min-w-0 flex-1 font-mono"
          autoFocus
          type="password"
          autoComplete="current-password"
          placeholder="************"
          value={token}
          onChange={e => setToken(e.target.value)}
          aria-label={t('Enter Password')}
        />
        <button className="md3-button-primary" type="submit" aria-label={t('Continue')}>
          <span className="hidden sm:inline">{t('Continue')}</span>
          <FontAwesomeIcon icon="arrow-right" />
        </button>
      </form>
    </section>
  )
}

export default Auth
