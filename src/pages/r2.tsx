import Head from 'next/head'
import { serverSideTranslations } from 'next-i18next/serverSideTranslations'

import siteConfig from '../../config/site.config'
import PageShell from '../components/PageShell'
import R2Browser from '../components/R2Browser'

export default function R2Page() {
  return (
    <PageShell>
      <Head>
        <title>{`R2 · ${siteConfig.title}`}</title>
        <meta name="robots" content="noindex, nofollow" />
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
