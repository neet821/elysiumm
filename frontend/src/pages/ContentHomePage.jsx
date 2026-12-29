import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { BookOpen, ChevronDown, Library, NotebookPen, Clapperboard, Disc3, Gamepad2, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { useHomeSidebar } from '../contexts/HomeSidebarContext.jsx'
import HomeNavigation from '../components/layout/HomeNavigation.jsx'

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

function previewUrl(src, size) {
  return src.startsWith('/media/') && !/[?#]/.test(src) ? src + '?preview=' + size : src
}

const ARTICLES_PER_PAGE = 3
const ESSAY_COLLAPSE_THRESHOLD = 120
const RECORD_REVIEW_PREVIEW_LENGTH = 72
const ARTICLE_REFRESH_INTERVAL_MS = 15000
const DEFAULT_ARTICLE_TITLE_SCALE = 0.8

function normalizeArticleTitleScale(value) {
  const scale = Number(value)
  return Number.isFinite(scale) && scale >= 0.6 && scale <= 1.2 ? scale : DEFAULT_ARTICLE_TITLE_SCALE
}

function articleType(item) {
  return item.type || (item.contentType === 'photo' ? 'image' : item.contentType)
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

function ArticleCover({ src, title, onError, featured }) {
  const dialog = useRef(null)
  const [ready, setReady] = useState(false)

  function enlarge(event) {
    const from = event.currentTarget.getBoundingClientRect()
    const modal = dialog.current
    const image = event.currentTarget.querySelector('img')
    if (!image.naturalWidth) return
    modal.querySelector('img').src = src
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
      <button type="button" className="article-card-cover article-card-cover--centered article-card-cover--compact"
        aria-label={`放大配图：${title}`} disabled={!ready} onClick={enlarge}>
        <img src={previewUrl(src, featured ? 'article' : 'list')} alt={title} loading={featured ? 'eager' : 'lazy'} onLoad={() => setReady(true)} onError={onError} />
      </button>
      <dialog className="cover-lightbox" ref={dialog} aria-label={title} onClick={() => dialog.current.close()}>
        <img alt={title} />
        <button type="button" aria-label="关闭配图"><X size={20} /></button>
      </dialog>
    </>
  )
}

function LegacyArticleCard({ item, featured }) {
  const cover = coverUrl(item)
  const [failedCover, setFailedCover] = useState('')
  return (
    <article className="article-card article-card--featured">
      <div className="article-card-info">
        <h2><Link to={articleHref(item)}>{item.title}</Link></h2>
        {cover && cover !== failedCover && (
          <ArticleCover featured={featured} key={cover} src={cover} title={item.title} onError={() => setFailedCover(cover)} />
        )}
        <div className="article-card-preview">
          {item.excerpt && <MarkdownContent markdown={item.excerpt} className="article-card-preview-body" />}
          <time className="article-card-preview-time">{formatWritingDate(item.createdAt || item.date || item.updatedAt)}</time>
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
  const image = item.cover ? <img src={coverUrl(item)} alt={item.title} loading="lazy" /> : null
  return (
    <article className="photo-card">
      {image ? <div className="photo-frame">{image}</div> : <div className="photo-frame" />}
      <h3>{item.title}</h3>
      <div className="photo-meta">{formatDate(item.date || item.createdAt || item.updatedAt)}{item.location ? ` · ${item.location}` : ''}</div>
    </article>
  )
}

function RecordCard({ item }) {
  const [reviewExpanded, setReviewExpanded] = useState(false)
  const [reviewPopoverStyle, setReviewPopoverStyle] = useState(null)
  const reviewRegionRef = useRef(null)
  const image = item.cover
    ? <img src={previewUrl(coverUrl(item), 'record')} alt={item.title} loading="lazy" />
    : <span className="cover-missing">暂无封面</span>
  const review = String(item.review || '').trim()
  const hasReview = Boolean(review)
  const reviewPreview = review.length > RECORD_REVIEW_PREVIEW_LENGTH
    ? `${review.slice(0, RECORD_REVIEW_PREVIEW_LENGTH).trimEnd()}…`
    : review
  const fields = [
    item.author && <div key="author"><dt>作者</dt><dd>{item.author}</dd></div>,
    item.year && <div key="year"><dt>年份</dt><dd>{item.year}</dd></div>,
    item.country && <div key="country"><dt>国家</dt><dd>{item.country}</dd></div>,
    item.language && <div key="language"><dt>语言</dt><dd>{item.language}</dd></div>,
  ].filter(Boolean)

  useEffect(() => {
    if (!reviewExpanded) return undefined
    const closeOnOutsidePointer = (event) => {
      if (!reviewRegionRef.current?.contains(event.target)) setReviewExpanded(false)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer)
  }, [reviewExpanded])

  useLayoutEffect(() => {
    if (!reviewExpanded) {
      setReviewPopoverStyle(null)
      return undefined
    }

    const updateReviewPopoverPosition = () => {
      const reviewRegion = reviewRegionRef.current
      if (!reviewRegion) return
      const rect = reviewRegion.getBoundingClientRect()
      const width = Math.min(352, Math.max(0, window.innerWidth - 32))
      const maxHeight = Math.min(256, window.innerHeight * 0.5)
      const left = Math.max(16, Math.min(rect.left, window.innerWidth - width - 16))
      const top = Math.max(16, Math.min(rect.bottom + 6, window.innerHeight - maxHeight - 16))
      setReviewPopoverStyle({ left: `${left}px`, top: `${top}px`, width: `${width}px` })
    }

    updateReviewPopoverPosition()
    window.addEventListener('resize', updateReviewPopoverPosition)
    window.addEventListener('scroll', updateReviewPopoverPosition, true)
    return () => {
      window.removeEventListener('resize', updateReviewPopoverPosition)
      window.removeEventListener('scroll', updateReviewPopoverPosition, true)
    }
  }, [reviewExpanded])

  return (
    <article className={`record-card record-card--priority${reviewExpanded ? ' is-review-expanded' : ''}`}>
      <div className="record-cover">{image}</div>
      <div className="record-info">
        <h2><RecordTypeIcon type={item.type} /><span>{item.title}</span></h2>
        {fields.length > 0 && <dl className="record-details">{fields}</dl>}
        {item.createdAt && <div className="record-added-time"><span className="sr-only">添加时间：</span>{formatDate(item.createdAt)}</div>}
        {hasReview && <div className={`record-review${reviewExpanded ? ' is-expanded' : ''}`} ref={reviewRegionRef}>
          <div className="record-review-summary">
            <span className="sr-only">个人评论：</span>
            <span className="record-review-text">{reviewPreview}</span>
            <button
              className="record-review-toggle"
              type="button"
              aria-expanded={reviewExpanded}
              aria-label={reviewExpanded ? '收起完整评论' : '展开完整评论'}
              onClick={() => setReviewExpanded((value) => !value)}
            >
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          </div>
          {reviewExpanded && (
            <div className="record-review-popover" role="region" aria-label="完整评论" style={reviewPopoverStyle || undefined}>
              <p>{review}</p>
            </div>
          )}
        </div>}
      </div>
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

function PhotoGallery({ photos }) {
  const { state } = useLocation()
  const selected = photos.findIndex(item => item.slug === state?.selectedPhoto)
  const ordered = selected > 0 ? [photos[selected], ...photos.filter((_, i) => i !== selected)] : photos
  useLayoutEffect(() => { window.scrollTo(0, 0) }, [state?.selectedPhoto])
  return (
    <section className="photo-page" aria-labelledby="home-photos-title">
      <h1 id="home-photos-title">照片</h1>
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
  const [articles, setArticles] = useState(null)
  const [fullEssays, setFullEssays] = useState({})
  const [homeLabel, setHomeLabel] = useState('')
  const [articleTitleScale, setArticleTitleScale] = useState(DEFAULT_ARTICLE_TITLE_SCALE)
  const homeLabelLoadedRef = useRef(false)
  const [error, setError] = useState('')
  const { isOpen: homeSidebarOpen, close: closeHomeSidebar } = useHomeSidebar()
  const homeSidebarRef = useRef(null)
  const [selectedFeed, setSelectedFeed] = useState(null)
  const sidebarWasOpenRef = useRef(false)
  useEffect(() => {
    let active = true
    let hasLoaded = false
    const refreshArticles = async () => {
      try {
        const response = await fetch('/api/articles')
        if (!response.ok) throw new Error('服务器没有返回文章。')
        const data = await response.json()
        const items = await Promise.all((data.articles || []).map(enrichArticle))
        if (!active) return
        setArticles(items)
        setError('')
        hasLoaded = true
      } catch (reason) {
        if (active && !hasLoaded) setError(reason.message || '暂时无法打开')
      }
    }
    const refreshIfVisible = () => {
      if (document.visibilityState !== 'hidden') void refreshArticles()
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
  }, [])

  useEffect(() => {
    if (!articles) return undefined
    let active = true
    const essays = articles.filter((item) => articleType(item) === 'essay')
    Promise.all(essays.map(async (item) => {
      try {
        const response = await fetch(`/api/articles/${encodeURIComponent(item.slug)}`)
        return [item.slug, response.ok ? ((await response.json()).article || null) : null]
      } catch { return [item.slug, null] }
    })).then((entries) => { if (active) setFullEssays(Object.fromEntries(entries)) })
    return () => { active = false }
  }, [articles])

  useEffect(() => {
    if (!articles || homeLabelLoadedRef.current) return undefined
    homeLabelLoadedRef.current = true
    let active = true
    fetch('/api/homepage')
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!active) return
        setHomeLabel(data?.settings?.hero_prefix || '')
        setArticleTitleScale(normalizeArticleTitleScale(data?.settings?.article_title_scale))
      })
      .catch(() => {})
    return () => { active = false }
  }, [articles])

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
    homeSidebarRef.current.querySelector('.home-sidebar__close')?.focus()
    sidebarWasOpenRef.current = true
  }, [homeSidebarOpen])

  const pageParam = homeParams.get('page') || '1'
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }, [pageParam])

  if (error) return <section className="state"><h1>暂时无法打开</h1><p>{error}</p><Link to="/">返回首页</Link></section>
  if (!articles) return <section className="state" aria-busy="true"><p>{viewingPhotos ? '正在读取照片……' : '正在读取文章……'}</p></section>

  const sorted = [...articles].sort((a, b) => new Date(b.createdAt || b.date || b.updatedAt || 0) - new Date(a.createdAt || a.date || a.updatedAt || 0))
  const contentType = (item) => {
    const mediaRecordTypes = ['movie', 'album', 'book', 'game']
    if (mediaRecordTypes.includes(item.type) || mediaRecordTypes.includes(item.category) || mediaRecordTypes.includes(item.contentType)) return 'record'
    if (item.contentType) return item.contentType
    return articleType(item) === 'image' ? 'photo' : articleType(item)
  }
  const fullEssayBySlug = fullEssays
  const articleItems = sorted.filter((item) => contentType(item) === 'article')
  const essays = sorted.filter((item) => contentType(item) === 'essay')
  const records = sorted.filter((item) => contentType(item) === 'record')
  const photos = sorted.filter((item) => contentType(item) === 'photo')
  const feed = selectedFeed ?? (records.length || !essays.length ? 'records' : 'essays')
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
      {homeSidebarOpen && <button className="home-sidebar-backdrop" type="button" aria-label="关闭记录和随笔" onClick={closeHomeSidebar} />}
      <div className="home-layout" hidden={viewingPhotos}>
        <section className="home-main" aria-label="文章流">
          <h1 className="sr-only">首页</h1>
          <section className="articles-section">
            <div className="writing-list">
              {visibleArticles.length > 0
                ? visibleArticles.map((item, index) => <LegacyArticleCard featured={index === 0} key={item.slug} item={item} />)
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
        <aside
          ref={homeSidebarRef}
          className={`home-sidebar${homeSidebarOpen ? ' home-sidebar--drawer-open' : ''}`}
          id="home-sidebar"
          role={homeSidebarOpen ? 'dialog' : undefined}
          aria-modal={homeSidebarOpen ? 'true' : undefined}
          aria-label={homeSidebarOpen ? '侧栏内容' : undefined}
        >
          {homeSidebarOpen && (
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
          <div className="feed-tabs" role="tablist" aria-label="记录和随笔" onKeyDown={event => {
            const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
            if (!keys.includes(event.key)) return
            event.preventDefault()
            const first = event.key === 'Home' || (event.key !== 'End' && feed === 'essays')
            const tab = event.currentTarget.children[first ? 0 : 1]
            tab.focus()
            tab.click()
          }}>
            {Object.entries({ records: '记录', essays: '随笔' }).map(([key, name]) => (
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
              {records.length > 0
                ? records.map((item) => <RecordCard key={item.slug} item={item} />)
                : <p className="empty">还没有记录。</p>}
            </FeedViewport>
          </section>
          <section role="tabpanel" id="home-essays" aria-labelledby="home-essays-title"
            hidden={feed !== 'essays'} className="sidebar-section sidebar-section--essays">
            <FeedViewport name="essays">
              {essays.length > 0
                ? essays.map((item) => <LegacyEssayCard key={item.slug} item={item} markdown={fullEssayBySlug[item.slug]?.markdown} html={fullEssayBySlug[item.slug]?.html} />)
                : <p className="empty">还没有随笔。</p>}
            </FeedViewport>
          </section>
        </aside>
      </div>
      {viewingPhotos && <PhotoGallery photos={photos} />}
    </div>
  )
}

export function LegacyArticlePage() {
  const location = useLocation()
  const rawSlug = location.pathname.slice('/article/'.length)
  const [article, setArticle] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setArticle(null)
    setError('')
    fetch(`/api/articles/${rawSlug}`)
      .then((response) => { if (!response.ok) throw new Error(response.status === 404 ? '找不到这篇文章。' : '服务器没有返回文章。'); return response.json() })
      .then((data) => {
        if (!active) return
        const entry = data.article || data
        if (!entry.title && !entry.markdown && !entry.html) throw new Error('找不到这篇文章。')
        setArticle(entry)
      })
      .catch((reason) => { if (active) setError(reason.message || '暂时无法打开') })
    return () => { active = false }
  }, [rawSlug])

  if (error) return <section className="state"><h1>暂时无法打开</h1><p>{error}</p><Link to="/">返回首页</Link></section>
  if (!article) return <section className="state" aria-busy="true"><p>正在读取文章……</p></section>

  return (
    <div className="legacy-old-home">
      <article className="reader reader--article">
        <Link className="back-link" to="/" aria-label="返回首页" title="返回首页">←</Link>
        <header className="reader-header">
          <h1>{article.title}</h1>
        </header>
        <MarkdownContent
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
      <Link className="content-reader__back" to={`/content/${encodeURIComponent(article.contentType)}`}>← 返回{label}</Link>
      <header className="content-reader__header">
        <div className="content-reader__meta">{formatDate(article.date || article.createdAt || article.updatedAt)}{label && ` · ${label}`}</div>
        {article.cover && <img className="content-reader__cover" src={coverUrl(article)} alt="" />}
        <h1>{article.title}</h1>
        {article.excerpt && <p>{article.excerpt}</p>}
      </header>
      <MarkdownContent markdown={article.markdown} html={article.html} className="content-reader__body" />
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
