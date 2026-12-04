import Image from 'next/image'
import { Trans } from 'next-i18next'

const FourOhFour: React.FC<{ errorMsg: string }> = ({ errorMsg }) => {
  return (
    <section className="surface-card my-6 p-5 text-center sm:my-8 sm:p-8">
      <div className="mx-auto w-40 sm:w-48">
        <Image src="/images/fabulous-rip-2.png" alt="404" width={912} height={912} priority />
      </div>
      <div className="mx-auto mt-5 max-w-xl text-gray-600 dark:text-gray-300">
        <h1 className="mb-5 text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-100">
          <Trans>
            {/* eslint-disable-next-line react/no-unescaped-entities */}
            Oops, that's a <span className="underline decoration-red-500 decoration-wavy">four-oh-four</span>.
          </Trans>
        </h1>
        <div className="mb-5 overflow-hidden break-all rounded-2xl border border-gray-400/20 bg-gray-50 p-3 text-left font-mono text-xs dark:bg-gray-800">
          {errorMsg}
        </div>
        <p className="text-sm leading-6">
          <Trans>
            Press{' '}
            <kbd className="rounded-lg border border-gray-400/30 bg-gray-100 px-1.5 py-0.5 font-mono text-xs dark:bg-gray-800">
              F12
            </kbd>{' '}
            and open devtools for more details, or seek help at{' '}
            <a
              className="font-semibold text-green-800 hover:underline dark:text-green-300"
              href="https://github.com/spencerwooo/onedrive-vercel-index/discussions"
              target="_blank"
              rel="noopener noreferrer"
            >
              onedrive-vercel-index discussions
            </a>
            .
          </Trans>
        </p>
      </div>
    </section>
  )
}

export default FourOhFour
