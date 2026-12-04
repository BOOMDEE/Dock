import Head from 'next/head'
import { serverSideTranslations } from 'next-i18next/serverSideTranslations'

import siteConfig from '../../config/site.config'
import PageShell from '../components/PageShell'
import WorkspaceHero from '../components/WorkspaceHero'
import FileListing from '../components/FileListing'
import Breadcrumb from '../components/Breadcrumb'
import SwitchLayout from '../components/SwitchLayout'

export default function Home() {
  return (
    <PageShell>
      <Head>
        <title>{siteConfig.title}</title>
      </Head>

      <div className="workspace-page">
        <WorkspaceHero />
        <nav className="workspace-toolbar" aria-label="File navigation">
          <Breadcrumb />
          <div className="workspace-toolbar-controls">
            <SwitchLayout />
          </div>
        </nav>
        <FileListing />
      </div>
    </PageShell>
  )
}

export async function getServerSideProps({ locale }) {
  return {
    props: {
      ...(await serverSideTranslations(locale, ['common'])),
    },
  }
}
