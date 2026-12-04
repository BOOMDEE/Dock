import Head from 'next/head'
import { useRouter } from 'next/router'
import { serverSideTranslations } from 'next-i18next/serverSideTranslations'

import siteConfig from '../../config/site.config'
import PageShell from '../components/PageShell'
import FileListing from '../components/FileListing'
import Breadcrumb from '../components/Breadcrumb'
import SwitchLayout from '../components/SwitchLayout'

export default function Folders() {
  const { query } = useRouter()

  return (
    <PageShell>
      <Head>
        <title>{siteConfig.title}</title>
      </Head>

      <div className="workspace-page">
        <nav className="workspace-toolbar" aria-label="File navigation">
          <Breadcrumb query={query} />
          <div className="workspace-toolbar-controls">
            <SwitchLayout />
          </div>
        </nav>
        <FileListing query={query} />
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
