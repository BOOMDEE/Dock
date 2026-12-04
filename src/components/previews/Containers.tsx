export function PreviewContainer({ children }): JSX.Element {
  return <div className="preview-surface p-3 sm:p-5">{children}</div>
}

export function DownloadBtnContainer({ children }): JSX.Element {
  return <div className="download-bar">{children}</div>
}
