import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'next-i18next'

const WorkspaceHero = () => {
  const { t } = useTranslation()

  return (
    <section className="workspace-hero" aria-labelledby="workspace-title">
      <div className="workspace-hero-copy">
        <div className="workspace-hero-kicker">{t('Home')}</div>
        <h1 id="workspace-title" className="workspace-hero-title">
          {t('Your Data’s Home Port.')}
        </h1>
      </div>
      <div className="workspace-hero-art" aria-hidden="true">
        <span className="hero-orbit hero-orbit-one" />
        <span className="hero-orbit hero-orbit-two" />
        <span className="hero-cloud-mark">
          <FontAwesomeIcon icon="cloud" />
        </span>
      </div>
    </section>
  )
}

export default WorkspaceHero
