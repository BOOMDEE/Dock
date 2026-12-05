import { useRouter } from 'next/router'
import { getStoredToken } from '../../utils/publicRoute'
import { buildPathApiUrl } from '../../utils/pathQuery'
import DownloadButtonGroup from '../DownloadBtnGtoup'
import { DownloadBtnContainer } from './Containers'

const PDFEmbedPreview: React.FC<{ file: any }> = ({ file }) => {
  const { asPath } = useRouter()
  const hashedToken = getStoredToken(asPath)

  // Keep the PDF request same-origin. The previous remote PDF.js viewer made
  // a cross-origin request to this private R2-backed URL, which requires CORS
  // and cannot reliably read protected objects. Native viewers also support
  // byte ranges, so large PDFs remain streamed instead of buffered by Next.
  const url = buildPathApiUrl('/api/raw', asPath, { odpt: hashedToken ?? undefined })

  return (
    <div>
      <div className="w-full overflow-hidden rounded" style={{ height: '90vh' }}>
        <iframe title="PDF preview" src={url} frameBorder="0" width="100%" height="100%"></iframe>
      </div>
      <DownloadBtnContainer>
        <DownloadButtonGroup />
      </DownloadBtnContainer>
    </div>
  )
}

export default PDFEmbedPreview
