import { flushSync } from 'react-dom'
import { useHomeSidebar } from '../contexts/HomeSidebarContext.jsx'
import { Moon, Sun } from 'lucide-react'

export default function ThemeToggle() {
  const { dark, toggleTheme } = useHomeSidebar()
  const label = dark ? '切换到浅色模式' : '切换到深色模式'
  function switchMode(event) {
    if (!document.startViewTransition ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      toggleTheme()
      return
    }
    const root = document.documentElement
    if (root.classList.contains('switching-mode')) return
    const rect = event.currentTarget.getBoundingClientRect()
    root.style.setProperty('--switch-origin', `${rect.left + rect.width / 2}px ${rect.top + rect.height / 2}px`)
    root.classList.add('switching-mode')
    const transition = document.startViewTransition(() => flushSync(toggleTheme))
    transition.finished.finally(() => {
      root.classList.remove('switching-mode')
      root.style.removeProperty('--switch-origin')
    })
  }
  return (
    <button type="button" className="theme-toggle" data-dark={dark} aria-pressed={dark} onClick={switchMode} aria-label={label} title={label}>
      <span className="theme-toggle__thumb" aria-hidden="true" />
      <Sun size={15} aria-hidden="true" />
      <Moon size={15} aria-hidden="true" />
    </button>
  )
}
