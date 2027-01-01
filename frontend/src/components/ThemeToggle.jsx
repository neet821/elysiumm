import { useHomeSidebar } from '../contexts/HomeSidebarContext.jsx'
import { Moon, Sun } from 'lucide-react'

export default function ThemeToggle() {
  const { dark, toggleTheme } = useHomeSidebar()
  const label = dark ? '切换到浅色模式' : '切换到深色模式'
  return (
    <button type="button" className="theme-toggle" data-dark={dark} aria-pressed={dark} onClick={toggleTheme} aria-label={label} title={label}>
      <span className="theme-toggle__thumb" aria-hidden="true" />
      <Sun size={15} aria-hidden="true" />
      <Moon size={15} aria-hidden="true" />
    </button>
  )
}
