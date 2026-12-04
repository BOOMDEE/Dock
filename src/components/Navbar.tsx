import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { IconName } from '@fortawesome/fontawesome-svg-core'
import Link from 'next/link'
import Image from 'next/image'
import { useTranslation } from 'next-i18next'

import siteConfig from '../../config/site.config'
import SwitchLang from './SwitchLang'

const Navbar = () => {
  const { t } = useTranslation()

  return (
    <header className="app-navbar">
      <div className="app-navbar-inner">
        <Link href="/" className="brand-link" aria-label={`${siteConfig.title} home`}>
          <span className="brand-mark">
            <Image src={siteConfig.icon} alt="" width={28} height={28} priority />
          </span>
          <span className="brand-name">{siteConfig.title}</span>
        </Link>

        <nav className="navbar-actions" aria-label={t('Site navigation')}>
          <div className="navbar-links">
            <SwitchLang />

            {siteConfig.links.map((link: { name: string; link: string }) => (
              <a
                key={link.name}
                href={link.link}
                target="_blank"
                rel="noopener noreferrer"
                className="navbar-link hidden md:inline-flex"
              >
                <FontAwesomeIcon icon={['fab', link.name.toLowerCase() as IconName]} />
                <span>{t(link.name)}</span>
              </a>
            ))}

            {siteConfig.email && (
              <a href={siteConfig.email} className="navbar-link hidden lg:inline-flex">
                <FontAwesomeIcon icon={['far', 'envelope']} />
                <span>{t('Email')}</span>
              </a>
            )}
          </div>
        </nav>
      </div>
    </header>
  )
}

export default Navbar
