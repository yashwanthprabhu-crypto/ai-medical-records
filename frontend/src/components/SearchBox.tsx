import { Search } from 'lucide-react'
import { useEffect, useRef } from 'react'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

/** Search input; ⌘K (Mac) or Ctrl+K (elsewhere) focuses it from anywhere on the page. */
export function SearchBox({ value, onChange, placeholder, label, className = '' }: { value: string; onChange: (value: string) => void; placeholder: string; label: string; className?: string }) {
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    function focusOnShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    document.addEventListener('keydown', focusOnShortcut)
    return () => document.removeEventListener('keydown', focusOnShortcut)
  }, [])

  return (
    <label className={`search-box ${className}`}>
      <Search size={16} />
      <input ref={input} type="search" value={value} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') onChange('') }} placeholder={placeholder} aria-label={label} />
      <kbd aria-hidden="true">{isMac ? '⌘ K' : 'Ctrl K'}</kbd>
    </label>
  )
}
