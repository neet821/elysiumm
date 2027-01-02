import { useLayoutEffect } from 'react'
import { matchPath, useLocation } from 'react-router-dom'

const pages = [
  ['/', '文章'], ['/photos', '照片'], ['/about', '关于本站'], ['/article/*', '文章'], ['/content/*', '内容'],
  ['/login', '登录'], ['/register', '注册'], ['/account', '个人主页'], ['/live', '直播'],
  ['/rooms/music/*', '听歌房'], ['/rooms/watch/*', '观影房'],
  ['/admin/radio', '侧栏电台'], ['/admin/users', '用户管理'], ['/admin/files', '文件管理'],
  ['/admin/music', '曲库账户'], ['/admin/services', '服务器状态'], ['/admin/site-social', '社交链接'], ['/admin/*', '管理后台'],
  ['/transfer/*', '文件传输'], ['/:token', '文件传输'],
]

export function usePageTitle(title) {
  useLayoutEffect(() => {
    if (title) document.title = title
  }, [title])
}

export default function PageTitle({ transferHost }) {
  const { pathname } = useLocation()
  const title = pages.find(([path]) => matchPath(path, pathname))?.[1]
  usePageTitle(transferHost && pathname === '/' ? '文件管理' : title || '页面不存在')
  return null
}
