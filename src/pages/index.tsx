import Head from 'next/head'
import { serverSideTranslations } from 'next-i18next/serverSideTranslations'

import siteConfig from '../../config/site.config'
import PageShell from '../components/PageShell'
import R2Browser from '../components/R2Browser'

export default function Home() {
  return (
    <PageShell>
      <Head>
        <title>{siteConfig.title}</title>
        <meta name="description" content="A password-protected, read-only S3 object browser." />
      </Head>
      <R2Browser />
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
