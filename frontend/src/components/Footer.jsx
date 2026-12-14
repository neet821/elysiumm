export function Footer({ showCopyright = true }) {
  return (
    <footer className="app-footer">
      <div className="app-footer__inner">
        {showCopyright && <span>© 2026</span>}
        <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
          鄂ICP备2025138890号-2
        </a>
      </div>
    </footer>
  )
}

export default Footer
