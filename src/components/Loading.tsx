const Loading: React.FC<{ loadingText: string }> = ({ loadingText }) => {
  return (
    <div
      className="page-status flex items-center justify-center gap-3 rounded-3xl py-28 text-sm font-semibold"
      role="status"
    >
      <LoadingIcon className="h-5 w-5 animate-spin text-green-700 dark:text-green-300" />
      <div>{loadingText}</div>
    </div>
  )
}

export const LoadingIcon: React.FC<{ className?: string }> = ({ className }) => {
  return (
    <svg className={className} xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
      />
    </svg>
  )
}

export default Loading
