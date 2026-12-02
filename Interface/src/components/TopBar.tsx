import { PanelLeftClose, PanelLeftOpen, FlaskConical, Server, MessagesSquare, LayoutDashboard, CircuitBoard, Magnet, Cpu, LogOut, Library } from 'lucide-react'
import { useSessionStore } from '../store/useSessionStore'
import { useAuthStore } from '../store/useAuthStore'
import { useTools } from '../courses/useCourse'
import { findCourse, findModule } from '../data/labCatalog'
import { USE_MOCK, BACKEND_CONTRACT, BACKEND_LABEL } from '../services/aiClient'
import { REQUIRE_LOGIN } from '../services/config'
import type { AppView } from '../types/api'

const VIEWS: Array<{ id: AppView; label: string; icon: typeof MessagesSquare }> = [
  { id: 'chat', label: 'Chat', icon: MessagesSquare },
  { id: 'labs', label: 'Labs', icon: Library },
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'resistor', label: 'Resistor codes', icon: CircuitBoard },
  { id: 'capInductor', label: 'Cap & inductor codes', icon: Magnet },
  { id: 'board', label: 'Pinout', icon: Cpu },
]

interface Props {
  onToggleSidebar: () => void
  sidebarExpanded: boolean
}

export function TopBar({ onToggleSidebar, sidebarExpanded }: Props) {
  const context = useSessionStore((s) => s.context)
  const view = useSessionStore((s) => s.view)
  const setView = useSessionStore((s) => s.setView)
  const user = useAuthStore((s) => s.user)
  const email = user?.email ?? null
  const signOut = useAuthStore((s) => s.signOut)
  // Also re-renders when the TA renames a lab; the catalog lookups below read the same data.
  const tools = useTools()
  const course = findCourse(context.courseId)
  const mod = findModule(context.courseId, context.labModuleId)

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-paper-2/80 px-3 backdrop-blur md:gap-3 md:px-4">
      <button
        type="button"
        className="icon-btn"
        onClick={onToggleSidebar}
        aria-label={sidebarExpanded ? 'Hide lab context sidebar' : 'Show lab context sidebar'}
        aria-controls="sidebar"
        aria-expanded={sidebarExpanded}
        title={sidebarExpanded ? 'Hide sidebar' : 'Show sidebar'}
      >
        {sidebarExpanded ? <PanelLeftClose size={18} aria-hidden="true" /> : <PanelLeftOpen size={18} aria-hidden="true" />}
      </button>

      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink" aria-hidden="true">
          <svg viewBox="0 0 32 32" width="20" height="20">
            <path d="M6 20 L11 20 L13 12 L16 24 L19 16 L21 20 L26 20" fill="none" stroke="#c9a227" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <div className="hidden leading-tight min-[480px]:block">
          <p className="whitespace-nowrap font-display text-[16px] font-semibold text-ink">AI Lab TA</p>
          <p className="hidden text-[11.5px] text-ink-muted xl:block">Socratic help for the bench, never the answer.</p>
        </div>
      </div>

      {/* View switcher */}
      <nav className="mx-auto flex items-center rounded-full border border-line bg-paper p-0.5" aria-label="Views">
        {VIEWS.filter((v) => (v.id === 'resistor' ? tools.resistor : v.id === 'capInductor' ? tools.capInductor : v.id === 'board' ? tools.board : true)).map((v) => {
          const Icon = v.icon
          const active = view === v.id
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => setView(v.id)}
              aria-current={active ? 'page' : undefined}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium transition-colors sm:px-3 ${
                active ? 'bg-ink text-paper-2 shadow-[var(--shadow-card)]' : 'text-ink-2 hover:bg-paper-2 hover:text-ink'
              }`}
              title={v.label}
            >
              <Icon size={15} aria-hidden="true" />
              <span className={active ? '' : 'sr-only sm:not-sr-only'}>{v.label}</span>
            </button>
          )
        })}
      </nav>

      <div className="flex items-center gap-2">
        <button
          type="button"
          className="hidden items-center gap-1.5 truncate rounded-lg px-2 py-1 text-[12.5px] text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink lg:flex"
          onClick={() => setView('labs')}
          aria-label={`Current lab: ${course?.code ?? ''} ${mod?.label ?? ''}. Change lab`}
          title="Change or upload a lab"
        >
          <FlaskConical size={13} className="text-gold-deep" aria-hidden="true" />
          <span className="font-medium">{course?.code}</span>
          <span className="text-ink-muted">/</span>
          <span className="max-w-[220px] truncate">{mod?.label}</span>
        </button>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] uppercase tracking-wide ${
            USE_MOCK ? 'border-gold/40 bg-gold-soft text-gold-deep' : 'border-scope-line bg-scope-soft text-scope-deep'
          }`}
          title={USE_MOCK ? 'Responses come from the local mock engine (VITE_USE_MOCK=true)' : `Connected to the backend using the ${BACKEND_CONTRACT} contract (POST ${BACKEND_CONTRACT === 'ask-v1' ? '/v1/ask' : BACKEND_CONTRACT === 'intelligence' ? '/api/ai-ta/query' : '/api/query'})`}
        >
          <Server size={11} aria-hidden="true" />
          <span className="hidden sm:inline">{BACKEND_LABEL}</span>
          <span className="sm:hidden">{USE_MOCK ? 'mock' : 'live'}</span>
        </span>
        {REQUIRE_LOGIN && (
          <>
            <span className="hidden max-w-[180px] truncate text-[12.5px] text-ink-2 xl:inline" title={email ?? undefined}>
              {email}
            </span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => void signOut()}
              aria-label={`Sign out ${email ?? ''}`.trim()}
              title={`Signed in as ${user?.name ?? email}. Sign out (your history stays saved${user?.source === 'local' ? ' in this browser' : ''}).`}
            >
              <LogOut size={17} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </header>
  )
}
