import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { BookOpen, ChevronDown, Library, NotebookPen, Clapperboard, Disc3, Gamepad2, MessageSquare, ArrowLeft, LayoutDashboard, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { useHomeNavigation, useHomeSidebar } from '../contexts/HomeSidebarContext.jsx'
import ThemeToggle from '../components/ThemeToggle.jsx'
import HomeNavigation from '../components/layout/HomeNavigation.jsx'
import { useDismissableLayer } from '../components/ui/useDismissableLayer.js'
import { usePublicContent } from '../contexts/PublicContentContext.jsx'
import { useMobileLayout } from '../contexts/useMobileLayout.js'

const ArticleMarkdown = lazy(() => import('./ArticleMarkdown.jsx'))

function ReaderContent({ markdown, html, className }) {
  if (!markdown) return <MarkdownContent html={html} className={className} />
  return <Suspense fallback={<MarkdownContent markdown={markdown} className={className} />}>
    <ArticleMarkdown markdown={markdown} className={className} />
  </Suspense>
}

const CATEGORY_LABELS = { article: '文章', essay: '随笔', photo: '照片', record: '记录' }
const RECORD_TYPES = {
  album: { label: '专辑', Icon: Disc3 },
  movie: { label: '电影', Icon: Clapperboard },
  game: { label: '游戏', Icon: Gamepad2 },
  book: { label: '书籍', Icon: BookOpen },
}

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.valueOf())
    ? String(value)
    : new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

function formatWritingDate(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.valueOf())
    ? String(value)
    : new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', day: 'numeric' }).format(date)
}

function contentHref(item) {
  return `/content/${encodeURIComponent(item.contentType)}/${encodeURIComponent(item.slug)}`
}

function coverUrl(item) {
  if (!item.cover) return ''
  if (/^(?:https?:|data:|\/)/i.test(item.cover)) return item.cover
  return `/media/${encodeURIComponent(item.slug)}/${encodeURIComponent(item.cover)}`
}

const ARTICLES_PER_PAGE = 3
const ESSAY_COLLAPSE_THRESHOLD = 120
const ARTICLE_REFRESH_INTERVAL_MS = 15000
const DEFAULT_ARTICLE_TITLE_SCALE = 0.8

function normalizeArticleTitleScale(value) {
  const scale = Number(value)
  return Number.isFinite(scale) && scale >= 0.6 && scale <= 1.2 ? scale : DEFAULT_ARTICLE_TITLE_SCALE
}

function articleType(item) {
  return item.type || (item.contentType === 'photo' ? 'image' : item.contentType)
}

function publicationDate(item) {
  return item.publishedAt || item.createdAt || item.date || item.updatedAt
}

function sortArticles(articles) {
  return [...articles].sort((a, b) => new Date(b.createdAt || b.date || b.updatedAt || 0) - new Date(a.createdAt || a.date || a.updatedAt || 0))
}

function contentType(item) {
  const mediaRecordTypes = ['movie', 'album', 'book', 'game']
  if (mediaRecordTypes.some(type => [item.type, item.category, item.contentType].includes(type))) return 'record'
  return item.contentType || (articleType(item) === 'image' ? 'photo' : articleType(item))
}

function articleHref(item) {
  return `/article/${encodeURIComponent(item.slug)}`
}

function contentTextLength(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, '')
    .replace(/[`*_#>\-[\]|]/g, '')
    .replace(/\s+/g, '')
    .length
}

async function enrichArticle(article) {
  if (!['movie', 'album', 'book', 'game'].includes(article.type) || article.cover || article.excerpt) return article
  try {
    const response = await fetch(`/api/metadata/search?type=${encodeURIComponent(article.type)}&q=${encodeURIComponent(article.title)}`)
    if (!response.ok) return article
    const result = (await response.json()).results?.[0]
    if (!result) return article
    return { ...article, cover: result.cover || article.cover, excerpt: result.description || article.excerpt, metadata: result }
  } catch {
    return article
  }
}

async function loadHomeArticles() {
  const response = await fetch('/api/articles')
  if (!response.ok) throw new Error('服务器没有返回文章。')
  const data = await response.json()
  return Promise.all((data.articles || []).map(enrichArticle))
}

function MarkdownContent({ markdown, html, fallback, className, id }) {
  return (
    <div className={className} id={id}>
      {html
          ? <div dangerouslySetInnerHTML={{ __html: html }} />
          : markdown
            ? <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>
          : fallback
            ? <p>{fallback}</p>
            : null}
    </div>
  )
}

function RecordTypeIcon({ type }) {
  const recordType = RECORD_TYPES[type] || { label: '记录', Icon: BookOpen }
  const Icon = recordType.Icon
  return (
    <span className="record-type-icon" aria-label={`${recordType.label}类型`} title={recordType.label}>
      <Icon aria-hidden="true" size={15} strokeWidth={1.8} />
    </span>
  )
}

function ArticleCover({ src, title, onError, className = 'article-card-cover article-card-cover--centered article-card-cover--compact' }) {
  const dialog = useRef(null)
  const [ready, setReady] = useState(false)

  function enlarge(event) {
    const from = event.currentTarget.getBoundingClientRect()
    const modal = dialog.current
    const image = event.currentTarget.querySelector('img')
    if (!image.naturalWidth) return
    modal.querySelector('img').src = image.currentSrc
    modal.showModal()
    if (!modal.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const to = modal.getBoundingClientRect()
    const dx = from.x + from.width / 2 - to.x - to.width / 2
    const dy = from.y + from.height / 2 - to.y - to.height / 2
    modal.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width})` },
      { transform: 'none' },
    ], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' })
  }
  return (
    <>
      <button type="button" className={className}
        aria-label={`放大配图：${title}`} disabled={!ready} onClick={enlarge}>
        <img src={src} alt={title} loading="lazy" onLoad={() => setReady(true)} onError={onError} />
      </button>
      <dialog className="cover-lightbox" ref={dialog} aria-label={title} onClick={() => dialog.current.close()}>
        <img alt={title} />
        <button type="button" aria-label="关闭配图"><X size={20} /></button>
      </dialog>
    </>
  )
}

function LegacyArticleCard({ item, homeSearch }) {
  const cover = coverUrl(item)
  const [failedCover, setFailedCover] = useState('')
  return (
    <article className="article-card article-card--featured">
      <div className="article-card-info">
        <h2><Link to={articleHref(item)} state={{ homeSearch }}>{item.title}</Link></h2>
        {cover && cover !== failedCover && (
          <ArticleCover key={cover} src={cover} title={item.title} onError={() => setFailedCover(cover)} />
        )}
        <div className="article-card-preview">
          {item.excerpt && <MarkdownContent markdown={item.excerpt} className="article-card-preview-body" />}
          <time className="article-card-preview-time">{formatWritingDate(publicationDate(item))}</time>
        </div>
      </div>
    </article>
  )
}

function LegacyEssayCard({ item, markdown, html }) {
  const [expanded, setExpanded] = useState(false)
  const bodyId = `essay-body-${encodeURIComponent(item.slug)}`
  const source = markdown || html || item.excerpt || ''
  const collapsible = contentTextLength(source) > ESSAY_COLLAPSE_THRESHOLD
  return (
    <article className={`essay-card essay-card--compact${collapsible ? ' essay-card--collapsible' : ''}${expanded ? ' is-expanded' : ''}`}>
      <h2>{item.title}</h2>
      <MarkdownContent markdown={markdown} html={html} fallback={item.excerpt} className="essay-body" id={bodyId} />
      {collapsible && (
        <button
          className="essay-toggle"
          type="button"
          aria-controls={bodyId}
          aria-expanded={expanded}
          aria-label={expanded ? '收起随笔' : '展开随笔'}
          onClick={() => setExpanded((value) => !value)}
        >
          <ChevronDown className="essay-toggle-icon" size={14} aria-hidden="true" />
          {expanded ? '收起' : '展开'}
        </button>
      )}
      <time className="card-time">{formatDate(item.createdAt || item.date || item.updatedAt)}</time>
    </article>
  )
}

function LegacyPhotoCard({ item }) {
  const src = coverUrl(item)
  const [format, setFormat] = useState('classic')
  const details = [formatDate(item.date || item.createdAt || item.updatedAt), item.location].filter(Boolean).join(' · ')
  return (
    <article className="photo-card" data-film={format}>
      {src ? (
        <a className="photo-frame" href={src} target="_blank" rel="noopener noreferrer" aria-label={`查看原图：${item.title}`}>
          <img src={src} alt={item.title} loading="lazy" onLoad={({ currentTarget: image }) => {
            const ratio = image.naturalWidth / image.naturalHeight
            setFormat(ratio > 1.6 ? 'wide' : ratio < .86 ? 'mini' : 'classic')
          }} />
        </a>
      ) : <div className="photo-frame" />}
      <div className="photo-caption">
        <h3 title={item.title}>{item.title}</h3>
        {details && <div className="photo-meta" title={details}>{details}</div>}
      </div>
    </article>
  )
}

function RecordCard({ item, expanded, onToggle }) {
  const image = item.cover
    ? <ArticleCover key={item.cover} src={coverUrl(item)} title={item.title} className="record-cover-button" />
    : <span className="cover-missing">暂无封面</span>
  const review = String(item.review || '').trim()
  const reviewId = `record-review-${encodeURIComponent(item.slug)}`
  const fields = [
    item.author && <div key="author"><dt>作者</dt><dd>{item.author}</dd></div>,
    item.year && <div key="year"><dt>年份</dt><dd>{item.year}</dd></div>,
    item.country && <div key="country"><dt>国家</dt><dd>{item.country}</dd></div>,
    item.language && <div key="language"><dt>语言</dt><dd>{item.language}</dd></div>,
  ].filter(Boolean)

  return (
    <article className={`record-card record-card--priority${expanded ? ' is-review-expanded' : ''}`}>
      <div className="record-cover">{image}</div>
      <div className="record-info">
        <h2 title={item.title}><RecordTypeIcon type={item.type} /><span>{item.title}</span></h2>
        {fields.length > 0 && <dl className="record-details">{fields}</dl>}
        <div className="record-card-meta">
          {item.createdAt && <time className="record-added-time" title="添加日期">{formatDate(item.createdAt)}</time>}
          {review && (
            <button className="record-review-toggle" type="button" aria-expanded={expanded} aria-controls={reviewId}
              aria-label={`${expanded ? '收起' : '展开'}《${item.title}》的短评`} onClick={onToggle}>
              <MessageSquare aria-hidden="true" size={12} />
              短评
            </button>
          )}
        </div>
      </div>
      {review && (
        <p id={reviewId} className="record-review-text" hidden={!expanded}>{review}</p>
      )}
    </article>
  )
}

function FeedViewport({ name, children }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    function updateEdges() {
      const remaining = el.scrollHeight - el.clientHeight - el.scrollTop
      el.parentElement.classList.toggle('has-before', el.scrollTop > 1)
      el.parentElement.classList.toggle('has-after', remaining > 1)
    }
    updateEdges()
    const observer = typeof ResizeObserver !== 'undefined' && new ResizeObserver(updateEdges)
    if (observer) {
      observer.observe(el)
      observer.observe(el.firstElementChild)
    }
    el.addEventListener('scroll', updateEdges, { passive: true })
    return () => {
      if (observer) observer.disconnect()
      el.removeEventListener('scroll', updateEdges)
    }
  }, [])
  return (
    <div ref={ref} tabIndex={0} className={`sidebar-scroll-viewport sidebar-scroll-viewport--independent sidebar-scroll-viewport--${name}`}>
      <div className="feed-items">{children}</div>
    </div>
  )
}

function HomeFeed({ articles, enabled = true, loadError = false }) {
  const { isOpen: homeSidebarOpen, close: closeHomeSidebar } = useHomeSidebar()
  const mobile = useMobileLayout()
  const content = usePublicContent()
  const homeSidebarRef = useRef(null)
  const sidebarWasOpenRef = useRef(false)
  const [selectedFeed, setSelectedFeed] = useState(null)
  const [expandedReview, setExpandedReview] = useState(null)
  const [fullEssays, setFullEssays] = useState({})
  const sorted = sortArticles(articles || [])
  const records = sorted.filter(item => contentType(item) === 'record')
  const essays = sorted.filter(item => contentType(item) === 'essay')
  const feed = selectedFeed ?? (records.length || !essays.length ? 'records' : 'essays')
  const status = loadError ? '侧栏暂时加载失败。' : articles ? '' : '正在加载侧栏……'
  useDismissableLayer({ containerRef: homeSidebarRef, onDismiss: closeHomeSidebar, open: enabled && homeSidebarOpen })

  useEffect(() => {
    if (!articles || !enabled || (mobile && !homeSidebarOpen) || feed !== 'essays') return undefined
    let active = true
    const essays = articles.filter(item => contentType(item) === 'essay')
    Promise.all(essays.map(async (item) => {
      try {
        const path = `/api/articles/${encodeURIComponent(item.slug)}`
        const detail = await content.request(`${path}:${item.updatedAt || item.createdAt || ''}`, async () => {
          const response = await fetch(path)
          if (!response.ok) throw new Error('无法读取随笔')
          return (await response.json()).article || null
        }, { freshness: 60000 })
        return [item.slug, detail]
      } catch { return [item.slug, null] }
    })).then((entries) => { if (active) setFullEssays(Object.fromEntries(entries)) })
    return () => { active = false }
  }, [articles, content, enabled, feed, homeSidebarOpen, mobile])

  useEffect(() => {
    if (!homeSidebarOpen || !homeSidebarRef.current) {
      if (sidebarWasOpenRef.current) {
        const toggle = [...document.querySelectorAll('[aria-label="收起记录和随笔"], [aria-label="展开记录和随笔"]')].find((element) => {
          const style = getComputedStyle(element)
          const rect = element.getBoundingClientRect()
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
        })
        toggle?.focus()
        sidebarWasOpenRef.current = false
      }
      return
    }
    homeSidebarRef.current.scrollTop = 0
    homeSidebarRef.current.querySelector('[role=tab][aria-selected=true]')?.focus()
    sidebarWasOpenRef.current = true
  }, [homeSidebarOpen])

  return (
    <>
      {homeSidebarOpen && <button className="home-sidebar-backdrop" type="button" aria-label="关闭记录和随笔" onClick={closeHomeSidebar} />}
      <aside
        ref={homeSidebarRef}
        className={`home-sidebar${homeSidebarOpen ? ' home-sidebar--drawer-open' : ''}`}
        id="home-sidebar"
        role={homeSidebarOpen ? 'dialog' : undefined}
        aria-modal={homeSidebarOpen ? 'true' : undefined}
        tabIndex={homeSidebarOpen ? -1 : undefined}
        aria-label={homeSidebarOpen ? '侧栏内容' : undefined}
      >
        {homeSidebarOpen && !mobile && (
          <button
            className="home-sidebar__close"
            type="button"
            aria-label="收起记录和随笔"
            title="收起记录和随笔"
            onClick={closeHomeSidebar}
          >
            <X size={19} aria-hidden="true" />
          </button>
        )}
        {mobile && <div className="mobile-sidebar-theme">
          <MobileSidebarTheme />
        </div>}
        <div className="feed-tabs" role="tablist" aria-label="记录和随笔" onKeyDown={event => {
          const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
          if (!keys.includes(event.key)) return
          event.preventDefault()
          const first = event.key === 'Home' || (event.key !== 'End' && feed === 'essays')
          const tab = event.currentTarget.children[first ? 0 : 1]
          tab.focus()
          tab.click()
        }}>
          {Object.entries({ records: '最近', essays: '随笔' }).map(([key, name]) => (
            <button key={key} type="button" role="tab" id={`home-${key}-title`}
              aria-selected={feed === key} aria-controls={`home-${key}`}
              tabIndex={feed === key ? 0 : -1} onClick={() => setSelectedFeed(key)}>
              {key === 'records' ? <Library size={16} aria-hidden="true" /> : <NotebookPen size={16} aria-hidden="true" />}
              {name}
            </button>
          ))}
        </div>
        <section role="tabpanel" id="home-records" aria-labelledby="home-records-title"
          hidden={feed !== 'records'} className="sidebar-section sidebar-section--records">
          <FeedViewport name="records">
            {status ? <p className="empty" role="status">{status}</p> : records.length > 0
              ? records.map((item) => (
                <RecordCard key={item.slug} item={item} expanded={expandedReview === item.slug}
                  onToggle={() => setExpandedReview((current) => current === item.slug ? null : item.slug)} />
              ))
              : <p className="empty">还没有记录。</p>}
          </FeedViewport>
        </section>
        <section role="tabpanel" id="home-essays" aria-labelledby="home-essays-title"
          hidden={feed !== 'essays'} className="sidebar-section sidebar-section--essays">
          <FeedViewport name="essays">
            {status ? <p className="empty" role="status">{status}</p> : essays.length > 0
              ? essays.map((item) => <LegacyEssayCard key={item.slug} item={item} markdown={fullEssays[item.slug]?.markdown} html={fullEssays[item.slug]?.html} />)
              : <p className="empty">还没有随笔。</p>}
          </FeedViewport>
        </section>
      </aside>
    </>
  )
}

function MobileSidebarTheme() {
  const { isAdmin } = useHomeNavigation()
  return <>
    {isAdmin && <Link className="mobile-sidebar-theme__admin" to="/admin/radio"><LayoutDashboard size={19} aria-hidden="true" />管理后台</Link>}
    <ThemeToggle />
  </>
}

export function MobileHomeFeedOverlay() {
  const content = usePublicContent()
  const { isOpen } = useHomeSidebar()
  const [articles, setArticles] = useState(() => content.read('home:articles') || null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!isOpen) return undefined
    let active = true
    setFailed(false)
    content.request('home:articles', loadHomeArticles)
      .then(items => { if (active) setArticles(items) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [isOpen, content])
  return (
    <div className="legacy-old-home legacy-old-home--flat mobile-feed-overlay">
      <HomeFeed articles={articles} loadError={failed && !articles} />
    </div>
  )
}

function PhotoGallery({ photos }) {
  const { state } = useLocation()
  const selected = photos.findIndex(item => item.slug === state?.selectedPhoto)
  const ordered = selected > 0 ? [photos[selected], ...photos.filter((_, i) => i !== selected)] : photos
  useLayoutEffect(() => { window.scrollTo(0, 0) }, [state?.selectedPhoto])
  return (
    <section className="photo-page" aria-labelledby="home-photos-title">
      <h1 className="sr-only" id="home-photos-title">照片</h1>
      <div className="photo-strip-grid">
        {photos.length > 0
          ? ordered.map((item) => <LegacyPhotoCard key={item.slug} item={item} />)
          : <p className="photo-strip-empty">还没有照片。</p>}
      </div>
    </section>
  )
}

export function ArticleFlowHome() {
  const location = useLocation()
  const viewingPhotos = location.pathname === '/photos'
  const [searchParams] = useSearchParams()
  const homeParams = viewingPhotos ? new URLSearchParams(location.state?.homeSearch) : searchParams
  const homeScroll = useRef(0)
  useLayoutEffect(() => {
    if (viewingPhotos) {
      homeScroll.current = window.scrollY
      window.scrollTo(0, 0)
      const previousTitle = document.title
      document.title = '照片'
      return () => { document.title = previousTitle }
    }
    window.scrollTo(0, homeScroll.current)
  }, [viewingPhotos])
  const content = usePublicContent()
  const [articles, setArticles] = useState(() => content.read('home:articles') || null)
  const [homeLabel, setHomeLabel] = useState('')
  const [articleTitleScale, setArticleTitleScale] = useState(DEFAULT_ARTICLE_TITLE_SCALE)
  const homeLabelLoadedRef = useRef(false)
  const [error, setError] = useState('')
  const mobile = useMobileLayout()
  useEffect(() => {
    let active = true
    let hasLoaded = Boolean(content.read('home:articles'))
    const refreshArticles = async (refresh = false) => {
      try {
        const items = await content.request('home:articles', loadHomeArticles, { refresh })
        if (!active) return
        setArticles(items)
        setError('')
        hasLoaded = true
      } catch (reason) {
        if (active && !hasLoaded) setError(reason.message || '暂时无法打开')
      }
    }
    const refreshIfVisible = () => {
      if (document.visibilityState !== 'hidden') void refreshArticles(true)
    }

    void refreshArticles()
    const intervalId = window.setInterval(refreshIfVisible, ARTICLE_REFRESH_INTERVAL_MS)
    window.addEventListener('focus', refreshIfVisible)
    document.addEventListener('visibilitychange', refreshIfVisible)
    return () => {
      active = false
      window.clearInterval(intervalId)
      window.removeEventListener('focus', refreshIfVisible)
      document.removeEventListener('visibilitychange', refreshIfVisible)
    }
  }, [content])

  useEffect(() => {
    if (!articles || homeLabelLoadedRef.current) return undefined
    homeLabelLoadedRef.current = true
    let active = true
    content.request('home:settings', async () => {
      const response = await fetch('/api/homepage')
      if (!response.ok) throw new Error('无法读取首页设置')
      return response.json()
    })
      .then((data) => {
        if (!active) return
        setHomeLabel(data?.settings?.hero_prefix || '')
        setArticleTitleScale(normalizeArticleTitleScale(data?.settings?.article_title_scale))
      })
      .catch(() => {})
    return () => { active = false }
  }, [articles, content])

  const pageParam = homeParams.get('page') || '1'
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }, [pageParam])

  if (error) return <section className="state"><h1>暂时无法打开</h1><p>{error}</p><Link to="/">返回首页</Link></section>
  if (!articles) return <section className="state" aria-busy="true"><p>{viewingPhotos ? '正在读取照片……' : '正在读取文章……'}</p></section>

  const sorted = sortArticles(articles)
  const articleItems = sorted.filter(item => contentType(item) === 'article')
    .sort((a, b) => new Date(publicationDate(b) || 0) - new Date(publicationDate(a) || 0))
  const photos = sorted.filter((item) => contentType(item) === 'photo')
  const totalPages = Math.max(1, Math.ceil(articleItems.length / ARTICLES_PER_PAGE))
  const requestedPage = Number.parseInt(homeParams.get('page') || '1', 10)
  const currentPage = Number.isFinite(requestedPage) ? Math.min(Math.max(requestedPage, 1), totalPages) : 1
  const visibleArticles = articleItems.slice((currentPage - 1) * ARTICLES_PER_PAGE, currentPage * ARTICLES_PER_PAGE)
  const paginationItems = Array.from(new Set([1, totalPages, currentPage - 1, currentPage, currentPage + 1].filter((page) => page >= 1 && page <= totalPages))).sort((a, b) => a - b).reduce((items, page, index, pages) => {
    if (index > 0 && page - pages[index - 1] > 1) items.push(`ellipsis-${page}`)
    items.push(page)
    return items
  }, [])

  return (
    <div className="legacy-old-home legacy-old-home--flat" style={{ '--home-article-title-scale': articleTitleScale }}>
      <HomeNavigation label={homeLabel} activeView={viewingPhotos ? 'photos' : 'home'} className="home-nav--local" />
      <div className="home-layout" hidden={viewingPhotos}>
        <section className="home-main" aria-label="文章流">
          <h1 className="sr-only">首页</h1>
          <section className="articles-section">
            <div className="writing-list">
              {visibleArticles.length > 0
                ? visibleArticles.map((item) => <LegacyArticleCard key={item.slug} item={item} homeSearch={homeParams.toString()} />)
                : <p className="empty">还没有文章。</p>}
            </div>
            {totalPages > 1 && (
              <nav className="home-pagination" aria-label="文章分页">
                {currentPage > 1
                  ? <Link className="home-pagination__previous" to={`/?page=${currentPage - 1}`} rel="prev">上一页</Link>
                  : <span className="home-pagination__disabled" aria-disabled="true">上一页</span>}
                {paginationItems.map((item) => typeof item === 'number'
                  ? <Link key={item} aria-current={item === currentPage ? 'page' : undefined} to={`/?page=${item}`}>{item}</Link>
                  : <span className="home-pagination__ellipsis" key={item} aria-hidden="true">…</span>)}
                {currentPage < totalPages
                  ? <Link className="home-pagination__next" to={`/?page=${currentPage + 1}`} rel="next">下一页</Link>
                  : <span className="home-pagination__disabled" aria-disabled="true">下一页</span>}
              </nav>
            )}
          </section>
        </section>
        {(!viewingPhotos || !mobile) && <HomeFeed articles={articles} enabled={!viewingPhotos} />}
      </div>
      {viewingPhotos && <PhotoGallery photos={photos} />}
    </div>
  )
}

export function LegacyArticlePage() {
  const location = useLocation()
  const mobile = useMobileLayout()
  const rawSlug = location.pathname.slice('/article/'.length)
  const content = usePublicContent()
  const path = `/api/articles/${rawSlug}`
  const [article, setArticle] = useState(() => content.read(path) || null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setArticle(content.read(path) || null)
    setError('')
    content.request(path, async () => {
      const response = await fetch(path)
      if (!response.ok) throw new Error(response.status === 404 ? '找不到这篇文章。' : '服务器没有返回文章。')
      const data = await response.json()
      const entry = data.article || data
      if (!entry.title && !entry.markdown && !entry.html) throw new Error('找不到这篇文章。')
      return entry
    }, { freshness: 30000 }).then((entry) => { if (active) setArticle(entry) })
      .catch((reason) => { if (active) setError(reason.message || '暂时无法打开') })
    return () => { active = false }
  }, [path, content])

  if (error) return <section className="state"><h1>暂时无法打开</h1><p>{error}</p><Link to="/">返回首页</Link></section>
  if (!article) return <section className="state" aria-busy="true"><p>正在读取文章……</p></section>

  return (
    <div className="legacy-old-home">
      <article className="reader reader--article">
        <Link className="back-link mobile-back" to={{ pathname: '/', search: location.state?.homeSearch || '' }} aria-label="返回首页" title="返回首页">
          {mobile ? <ArrowLeft size={17} aria-hidden="true" /> : '←'}
        </Link>
        <header className="reader-header">
          <h1>{article.title}</h1>
        </header>
        <ReaderContent
          markdown={article.markdown}
          html={article.html}
          className="reader-body"
        />
      </article>
    </div>
  )
}

function ContentCard({ item }) {
  return (
    <article className={`content-card content-card--${item.contentType || 'article'}`}>
      <Link to={contentHref(item)} className="content-card__link">
        <span className="content-card__cover">
          {item.cover ? <img src={coverUrl(item)} alt="" loading="lazy" /> : <span>暂无封面</span>}
        </span>
        <span className="content-card__body">
          <strong>{item.title}</strong>
          {(item.author || item.year || item.location) && <small>{[item.author, item.year, item.location].filter(Boolean).join(' · ')}</small>}
          {item.excerpt && <p>{item.excerpt}</p>}
        </span>
      </Link>
    </article>
  )
}

function CategoryNav({ categories }) {
  return (
    <nav className="content-nav" aria-label="内容分类">
      <Link to="/">全部</Link>
      {categories.map((category) => <Link key={category.id} to={`/content/${encodeURIComponent(category.id)}`}>{category.label} <span>{category.items.length}</span></Link>)}
    </nav>
  )
}

function ContentListing({ categories, categoryId }) {
  const category = categoryId ? categories.find((item) => item.id === categoryId) : null
  const sections = category ? [category] : categories
  if (categoryId && !category) throw new Error('找不到这个分类。')

  return (
    <>
      <header className="content-intro"><p className="content-kicker">Obsidian</p><h1>{category?.label || '内容'}</h1><p>{category ? `${category.items.length} 条内容` : '从 Obsidian 同步的公开内容'}</p></header>
      <CategoryNav categories={categories} />
      <div className="content-flow">
        {sections.map((section) => (
          <section className="content-section" key={section.id}>
            {!category && <div className="content-section__heading"><h2>{section.label}</h2><Link to={`/content/${encodeURIComponent(section.id)}`}>查看全部 {section.items.length}</Link></div>}
            <div className={`content-grid content-grid--${section.id}`}>
              {section.items.length ? section.items.map((item) => <ContentCard item={item} key={`${item.contentType}-${item.slug}`} />) : <p className="content-empty">还没有内容。</p>}
            </div>
          </section>
        ))}
      </div>
    </>
  )
}

function ContentDetail({ article }) {
  const label = CATEGORY_LABELS[article.contentType] || article.contentType || ''
  return (
    <article className="content-reader">
      <Link className="content-reader__back mobile-back" aria-label={`返回${label}`} to={`/content/${encodeURIComponent(article.contentType)}`}>
        <ArrowLeft size={17} aria-hidden="true" /><span>返回{label}</span>
      </Link>
      <header className="content-reader__header">
        <div className="content-reader__meta">{formatDate(article.date || article.createdAt || article.updatedAt)}{label && ` · ${label}`}</div>
        {article.cover && <img className="content-reader__cover" src={coverUrl(article)} alt="" />}
        <h1>{article.title}</h1>
        {article.excerpt && <p>{article.excerpt}</p>}
      </header>
      <ReaderContent markdown={article.markdown} html={article.html} className="content-reader__body" />
    </article>
  )
}

export default function ContentHomePage() {
  const location = useLocation()
  const [payload, setPayload] = useState(null)
  const [article, setArticle] = useState(null)
  const [error, setError] = useState('')

  const match = location.pathname.match(/^\/content\/([^/]+)(?:\/(.+))?$/)
  const categoryId = match?.[1] ? decodeURIComponent(match[1]) : null
  const articleSlug = match?.[2] ? decodeURIComponent(match[2]) : null

  useEffect(() => {
    let active = true
    setPayload(null)
    setArticle(null)
    setError('')
    const path = articleSlug
      ? `/api/content/${encodeURIComponent(categoryId)}/${encodeURIComponent(articleSlug)}`
      : '/api/content'
    fetch(path)
      .then((response) => { if (!response.ok) throw new Error(response.status === 404 ? '找不到这项内容。' : '服务器没有返回内容。'); return response.json() })
      .then((data) => { if (!active) return; if (articleSlug) setArticle(data.article); else setPayload(data) })
      .catch((reason) => { if (active) setError(reason.message || '暂时无法打开') })
    return () => { active = false }
  }, [categoryId, articleSlug])

  if (error) return <section className="content-state"><h1>暂时无法打开</h1><p>{error}</p><Link to="/">返回首页</Link></section>
  if (articleSlug && article) return <ContentDetail article={article} />
  if (!payload) return <section className="content-state" aria-busy="true"><p>正在载入内容…</p></section>
  return <ContentListing categories={payload.categories || []} categoryId={categoryId} />
}
