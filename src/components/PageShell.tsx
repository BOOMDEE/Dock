import { ReactNode } from 'react'
import Navbar from './Navbar'
import Footer from './Footer'

const PageShell = ({ children }: { children: ReactNode }) => {
  return (
    <div className="app-shell">
      <Navbar />
      <main className="app-main">{children}</main>
      <Footer />
    </div>
  )
}

export default PageShell
