import { Link } from 'react-router-dom'
import SocialLinks from '../components/site/SocialLinks.jsx'

export default function AboutSitePage() {
  return (
    <article className="site-about">
      <h1>关于本站</h1>
      <p>我是 neet821。这里是我的个人网站，平时在这里放文章、随笔、照片和一些日常记录。</p>
      <p>这些内容可以直接浏览。注册后，可以用自己的账号加入听歌房和观影房。</p>
      <SocialLinks />
      <Link className="site-about__back" to="/">返回首页</Link>
    </article>
  )
}
