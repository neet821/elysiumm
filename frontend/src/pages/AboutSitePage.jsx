import { useEffect, useState } from 'react'
import ArticleMarkdown from './ArticleMarkdown.jsx'
import { API_ENDPOINTS } from '../config.js'

export default function AboutSitePage() {
  const [markdown, setMarkdown] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    fetch(API_ENDPOINTS.SITE_ABOUT, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (typeof data?.markdown === 'string') setMarkdown(data.markdown)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  return (
    <div className="legacy-old-home">
      <article className="reader">
        <header className="reader-header">
          <h1>关于本站</h1>
        </header>
        {markdown === null ? (
          <div className="reader-body">
            <p>我是 neet821。这里是我的个人网站，平时在这里放文章、随笔、照片和一些日常记录。</p>
            <p>这些内容可以直接浏览。注册后，可以用自己的账号加入听歌房和观影房。</p>
          </div>
        ) : <ArticleMarkdown className="reader-body" markdown={markdown} />}
      </article>
    </div>
  )
}
