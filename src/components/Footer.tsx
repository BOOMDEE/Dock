import config from '../../config/site.config'

const createFooterMarkup = () => ({ __html: config.footer })

const Footer = () => {
  return <footer className="app-footer" dangerouslySetInnerHTML={createFooterMarkup()} />
}

export default Footer
