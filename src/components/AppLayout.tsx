import { useState, type ReactNode } from 'react'
import type { AppSection } from '../domain/models'
import type { ProxyHealthStatus } from '../api/topicStudyClient'

type NavItem = { id: AppSection; label: string; icon: ReactNode }

const iconProps = {
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
}

const I = {
  overview: (
    <svg {...iconProps}><rect x="3" y="3" width="7" height="9" rx="1" /><rect x="14" y="3" width="7" height="5" rx="1" /><rect x="14" y="12" width="7" height="9" rx="1" /><rect x="3" y="16" width="7" height="5" rx="1" /></svg>
  ),
  courses: (
    <svg {...iconProps}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /></svg>
  ),
  diagnostic: (
    <svg {...iconProps}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
  ),
  path: (
    <svg {...iconProps}><circle cx="6" cy="19" r="2.5" /><circle cx="18" cy="5" r="2.5" /><path d="M8 19h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h1" /></svg>
  ),
  profile: (
    <svg {...iconProps}><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6" /></svg>
  ),
  lesson: (
    <svg {...iconProps}><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5Z" /><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" /></svg>
  ),
  adaptive: (
    <svg {...iconProps}><path d="M22 12h-4l-3 9L9 3l-3 9H2" /></svg>
  ),
  demo: (
    <svg {...iconProps}><path d="m12 2 9 5-9 5-9-5Z" /><path d="m3 12 9 5 9-5" /><path d="m3 17 9 5 9-5" /></svg>
  ),
  report: (
    <svg {...iconProps}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" /><path d="M14 2v6h6" /><path d="M8 13h8M8 17h6" /></svg>
  ),
}

export const SECTION_HASHES: Record<AppSection, string> = {
  landing: '#/',
  overview: '#/overview',
  courses: '#/courses',
  diagnostic: '#/diagnostic',
  profile: '#/profile',
  path: '#/path',
  lesson: '#/lesson',
  adaptive: '#/adaptive',
  demo: '#/demo',
  report: '#/report',
}

export function hashForSection(section: AppSection): string {
  return SECTION_HASHES[section]
}

/** Parse a section hash like `#/lesson`. Returns null for empty hashes and
 * for plain in-page anchors (e.g. `#landing-how`) so they never hijack routing. */
export function sectionFromHash(hash: string): AppSection | null {
  if (!hash || !hash.startsWith('#/')) return null
  const match = (Object.entries(SECTION_HASHES) as Array<[AppSection, string]>)
    .find(([, value]) => value === hash)
  return match ? match[0] : null
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: I.overview },
  { id: 'courses', label: 'My courses', icon: I.courses },
  { id: 'diagnostic', label: 'Diagnostic', icon: I.diagnostic },
  { id: 'path', label: 'Learning path', icon: I.path },
  { id: 'profile', label: 'Knowledge profile', icon: I.profile },
  { id: 'lesson', label: 'AI lesson', icon: I.lesson },
  { id: 'adaptive', label: 'Adaptive learning', icon: I.adaptive },
  { id: 'demo', label: 'Stack vs Queue demo', icon: I.demo },
  { id: 'report', label: 'My report', icon: I.report },
]

type AppLayoutProps = {
  activeSection: AppSection
  onNavigate: (section: AppSection) => void
  proxyHealth: ProxyHealthStatus | null
  children: ReactNode
}

export function AppLayout({ activeSection, onNavigate, proxyHealth, children }: AppLayoutProps) {
  const [menuOpen, setMenuOpen] = useState(false)

  const go = (section: AppSection) => {
    setMenuOpen(false)
    onNavigate(section)
  }

  const backendLabel = !proxyHealth
    ? 'Checking backend…'
    : proxyHealth.available
      ? proxyHealth.mode === 'live'
        ? `Live Gemini (${proxyHealth.model ?? 'gemini'})`
        : 'Mock backend (no live AI)'
      : 'Local study mode'

  const nav = (withClass: string) => (
    <nav className={withClass} aria-label="Workspace navigation">
      {NAV_ITEMS.map((item) => (
        <button
          key={item.id}
          type="button"
          className={activeSection === item.id ? 'active' : undefined}
          aria-current={activeSection === item.id ? 'page' : undefined}
          onClick={() => go(item.id)}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  )

  return (
    <div className="workspace">
      <aside className={`sidebar${menuOpen ? ' open' : ''}`}>
        <div className="sidebar-brand">
          <span className="sidebar-brand-mark" aria-hidden="true">N</span>
          <span>
            <strong>Nexora</strong>
            <small>Understand deeply.</small>
          </span>
        </div>
        {nav('sidebar-nav')}
        <div className="sidebar-foot">
          <strong>{backendLabel}</strong>
          Progress is saved for this study session on the backend.
          <div style={{ marginTop: 10 }}>
            <button
              type="button"
              style={{ background: 'transparent', border: 0, color: '#A8CEC9', padding: 0, cursor: 'pointer', fontSize: 13 }}
              onClick={() => go('landing')}
            >
              ← Back to landing page
            </button>
          </div>
        </div>
      </aside>
      {menuOpen && <button type="button" aria-label="Close menu" className="drawer-backdrop" onClick={() => setMenuOpen(false)} />}
      <div className="workspace-main">
        <div className="mobile-topbar">
          <span className="wordmark"><span className="wordmark-mark">N</span><span>Nexora</span></span>
          <button
            type="button"
            className="mobile-menu-btn"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? 'Close' : 'Menu'}
          </button>
        </div>
        <main className="workspace-content">{children}</main>
      </div>
    </div>
  )
}

export function PageHeader({
  kicker,
  title,
  description,
  children,
}: {
  kicker: string
  title: string
  description?: string
  children?: ReactNode
}) {
  return (
    <header className="page-header">
      <div className="page-header-row">
        <div>
          <p className="kicker">{kicker}</p>
          <h1 tabIndex={-1}>{title}</h1>
          {description && <p>{description}</p>}
        </div>
        {children}
      </div>
    </header>
  )
}

export function EmptyState({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children?: ReactNode
}) {
  return (
    <div className="empty-state-card" role="status">
      <h2>{title}</h2>
      <p>{description}</p>
      {children && <div className="row">{children}</div>}
    </div>
  )
}
