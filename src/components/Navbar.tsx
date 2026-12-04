import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { IconName } from '@fortawesome/fontawesome-svg-core'
import { Dialog, Transition } from '@headlessui/react'
import toast, { Toaster } from 'react-hot-toast'
import { useHotkeys } from 'react-hotkeys-hook'

import Link from 'next/link'
import Image from 'next/image'
import { useRouter } from 'next/router'
import { Fragment, useEffect, useState } from 'react'
import { useTranslation } from 'next-i18next'

import siteConfig from '../../config/site.config'
import SearchModal from './SearchModal'
import SwitchLang from './SwitchLang'
import useDeviceOS from '../utils/useDeviceOS'

const Navbar = () => {
  const router = useRouter()
  const os = useDeviceOS()

  const [tokenPresent, setTokenPresent] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const openSearchBox = () => setSearchOpen(true)

  useHotkeys(`${os === 'mac' ? 'meta' : 'ctrl'}+k`, e => {
    openSearchBox()
    e.preventDefault()
  })

  useEffect(() => {
    const storedToken = () => siteConfig.protectedRoutes.some(r => localStorage.hasOwnProperty(r))
    setTokenPresent(storedToken())
  }, [])

  const { t } = useTranslation()

  const clearTokens = () => {
    setIsOpen(false)
    siteConfig.protectedRoutes.forEach(r => localStorage.removeItem(r))
    toast.success(t('Cleared all tokens'))
    setTimeout(() => router.reload(), 1000)
  }

  return (
    <header className="app-navbar">
      <Toaster position="top-right" />
      <SearchModal searchOpen={searchOpen} setSearchOpen={setSearchOpen} />

      <div className="app-navbar-inner">
        <Link href="/" className="brand-link" aria-label={`${siteConfig.title} home`}>
          <span className="brand-mark">
            <Image src={siteConfig.icon} alt="" width={28} height={28} priority />
          </span>
          <span className="brand-name">{siteConfig.title}</span>
        </Link>

        <div className="navbar-actions">
          <button className="md3-search-trigger" onClick={openSearchBox} aria-label={t('Search ...')}>
            <span className="search-trigger-label">
              <FontAwesomeIcon className="h-4 w-4 flex-shrink-0" icon="search" />
              <span className="truncate">{t('Search ...')}</span>
            </span>
            <span className="flex items-center gap-1">
              <kbd className="shortcut-key">{os === 'mac' ? '⌘' : 'Ctrl'}</kbd>
              <kbd className="shortcut-key">K</kbd>
            </span>
          </button>

          <div className="navbar-links">
            <Link href="/r2/" className="navbar-link" aria-label={t('R2 Browser')}>
              <FontAwesomeIcon icon="cloud" />
              <span>R2</span>
            </Link>
            <SwitchLang />

            {siteConfig.links.length !== 0 &&
              siteConfig.links.map((l: { name: string; link: string }) => (
                <a
                  key={l.name}
                  href={l.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="navbar-link hidden md:inline-flex"
                >
                  <FontAwesomeIcon icon={['fab', l.name.toLowerCase() as IconName]} />
                  <span>
                    {
                      // Append link name comments here to add translations
                      // t('Weibo')
                      t(l.name)
                    }
                  </span>
                </a>
              ))}

            {siteConfig.email && (
              <a href={siteConfig.email} className="navbar-link hidden lg:inline-flex">
                <FontAwesomeIcon icon={['far', 'envelope']} />
                <span>{t('Email')}</span>
              </a>
            )}

            {tokenPresent && (
              <button className="navbar-link" onClick={() => setIsOpen(true)}>
                <span className="hidden md:inline">{t('Logout')}</span>
                <FontAwesomeIcon icon="sign-out-alt" />
              </button>
            )}
          </div>
        </div>
      </div>

      <Transition appear show={isOpen} as={Fragment}>
        <Dialog
          as="div"
          className="fixed inset-0 z-[200] overflow-y-auto"
          open={isOpen}
          onClose={() => setIsOpen(false)}
        >
          <div className="min-h-screen px-4 text-center">
            <Transition.Child
              as={Fragment}
              enter="ease-out duration-200"
              enterFrom="opacity-0"
              enterTo="opacity-100"
              leave="ease-in duration-100"
              leaveFrom="opacity-100"
              leaveTo="opacity-0"
            >
              <Dialog.Overlay className="modal-backdrop" />
            </Transition.Child>

            <span className="inline-block h-screen align-middle" aria-hidden="true">
              &#8203;
            </span>

            <Transition.Child
              as={Fragment}
              enter="ease-out duration-250"
              enterFrom="opacity-0 scale-95 translate-y-2"
              enterTo="opacity-100 scale-100 translate-y-0"
              leave="ease-in duration-150"
              leaveFrom="opacity-100 scale-100 translate-y-0"
              leaveTo="opacity-0 scale-95 translate-y-2"
            >
              <Dialog.Panel className="modal-panel my-8 p-6">
                <div className="flex items-start gap-4">
                  <span className="search-result-icon mt-1">
                    <FontAwesomeIcon icon="key" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <Dialog.Title className="text-xl font-bold tracking-tight">{t('Clear all tokens?')}</Dialog.Title>
                    <p className="mt-2 text-sm leading-6 opacity-75">
                      {t('These tokens are used to authenticate yourself into password protected folders, ') +
                        t('clearing them means that you will need to re-enter the passwords again.')}
                    </p>
                  </div>
                </div>

                <div className="mt-5 max-h-36 space-y-1 overflow-y-auto rounded-2xl bg-gray-50 p-3 font-mono text-xs dark:bg-gray-800">
                  {siteConfig.protectedRoutes.map((r, i) => (
                    <div key={i} className="flex items-center gap-2 truncate">
                      <FontAwesomeIcon icon="key" className="opacity-55" />
                      <span className="truncate">{r}</span>
                    </div>
                  ))}
                </div>

                <div className="mt-6 flex flex-wrap justify-end gap-2">
                  <button className="md3-button-tonal" onClick={() => setIsOpen(false)}>
                    {t('Cancel')}
                  </button>
                  <button className="md3-button-danger" onClick={clearTokens}>
                    <FontAwesomeIcon icon={['far', 'trash-alt']} />
                    <span>{t('Clear all')}</span>
                  </button>
                </div>
              </Dialog.Panel>
            </Transition.Child>
          </div>
        </Dialog>
      </Transition>
    </header>
  )
}

export default Navbar
