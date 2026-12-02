import { lazy, Suspense, useEffect, useState } from 'react'
import { TopBar } from './components/TopBar'
import { Sidebar } from './components/Sidebar'
import { ChatFeed } from './components/ChatFeed'
import { PromptBar } from './components/PromptBar'
import { PinnedImagePanel } from './components/PinnedImagePanel'
import { LoginPage } from './components/LoginPage'
import { SaveStatusBanner } from './components/SaveStatusBanner'
import { LabSessionBanner } from './components/LabSessionBanner'
import { useSessionStore } from './store/useSessionStore'
import { useAuthStore } from './store/useAuthStore'
import { REQUIRE_LOGIN } from './services/config'
import { useCourseStore } from './store/useCourseStore'
import { useTools } from './courses/useCourse'

// Secondary views are code-split; the chat is what loads at the bench.
const Dashboard = lazy(() => import('./components/Dashboard').then((m) => ({ default: m.Dashboard })))
const ResistorTool = lazy(() => import('./components/ResistorTool').then((m) => ({ default: m.ResistorTool })))
const CapInductorTool = lazy(() => import('./components/CapInductorTool').then((m) => ({ default: m.CapInductorTool })))
const BoardTool = lazy(() => import('./components/BoardTool').then((m) => ({ default: m.BoardTool })))
const LabLibrary = lazy(() => import('./components/LabLibrary').then((m) => ({ default: m.LabLibrary })))
const TAWorkspace = lazy(() => import('./components/ta/TAWorkspace').then((m) => ({ default: m.TAWorkspace })))

const DESKTOP = '(min-width: 1024px)'
const VIEW_LABEL = { chat: 'Chat', labs: 'Lab library', dashboard: 'Dashboard', resistor: 'Resistor color code', capInductor: 'Capacitor and inductor codes', board: 'Microcontroller pinout' } as const

export default function App() {
  const [taPreview, setTAPreview] = useState(false)
  // `?workspace=ta` opens the sign-in screen on the TA side (students never see a link to it).
  const [showWorkspaceLogin, setShowWorkspaceLogin] = useState(() => new URLSearchParams(window.location.search).get('workspace') === 'ta')
  const authStatus = useAuthStore((s) => s.status)
  const initAuth = useAuthStore((s) => s.init)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const view = useSessionStore((s) => s.view)
  const sidebarCollapsed = useSessionStore((s) => s.sidebarCollapsed)
  const toggleSidebar = useSessionStore((s) => s.toggleSidebar)
  const setView = useSessionStore((s) => s.setView)
  const setDraft = useSessionStore((s) => s.setDraft)
  const tools = useTools()
  const hasPinned = useSessionStore((s) => s.pinnedImage !== null) && tools.benchPhoto
  const loadCourses = useCourseStore((s) => s.load)
  const coursesStatus = useCourseStore((s) => s.status)
  const taRestore = useCourseStore((s) => s.taRestore)
  const taSignOut = useCourseStore((s) => s.taSignOut)

  // Courses first (the TA's setup decides what the student sees), then ask the sign-in provider
  // (local accounts or Purdue) whether someone is still signed in, so their saved lab resolves.
  useEffect(() => {
    void loadCourses().finally(() => {
      if (REQUIRE_LOGIN) void initAuth()
    })
    void taRestore()
  }, [loadCourses, initAuth, taRestore])

  // Close the mobile drawer on Escape.
  useEffect(() => {
    if (!drawerOpen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawerOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen])

  // One button, two behaviours: a drawer on small screens, a collapsible column on large ones.
  const onToggleSidebar = () => {
    if (window.matchMedia(DESKTOP).matches) toggleSidebar()
    else setDrawerOpen((o) => !o)
  }

  const sidebarExpanded = window.matchMedia(DESKTOP).matches ? !sidebarCollapsed : drawerOpen

  if (coursesStatus === 'loading' || (REQUIRE_LOGIN && authStatus === 'loading')) {
    return (
      <main className="flex min-h-dvh items-center justify-center text-[13px] text-ink-muted" aria-busy="true">
        Checking sign-in…
      </main>
    )
  }
  if (taPreview)
    return (
      <Suspense
        fallback={
          <main className="p-8" role="status">
            Loading TA workspace…
          </main>
        }
      >
        <TAWorkspace
          onExit={() => {
            void taSignOut()
            setTAPreview(false)
            // Back to the student side when someone is signed in there (or no sign-in is needed);
            // only a browser with nobody signed in goes back to the sign-in screen.
            const studentIn = !REQUIRE_LOGIN || authStatus === 'signed-in'
            setShowWorkspaceLogin(!studentIn)
            if (studentIn) window.history.replaceState(null, '', window.location.pathname)
          }}
        />
      </Suspense>
    )
  const signedIn = !REQUIRE_LOGIN || authStatus === 'signed-in'
  if (showWorkspaceLogin || !signedIn)
    return (
      <LoginPage
        initialRole={showWorkspaceLogin ? 'ta' : 'student'}
        onTAPreview={() => setTAPreview(true)}
        onStudentSignedIn={() => setShowWorkspaceLogin(false)}
        onStudentDemo={signedIn ? () => setShowWorkspaceLogin(false) : undefined}
      />
    )

  return (
    <div className="flex h-dvh flex-col">
      <TopBar onToggleSidebar={onToggleSidebar} sidebarExpanded={sidebarExpanded} />
      {REQUIRE_LOGIN && <SaveStatusBanner />}
      <LabSessionBanner />
      <div className="flex min-h-0 flex-1">
        <Sidebar open={drawerOpen} collapsed={sidebarCollapsed} onClose={() => setDrawerOpen(false)} />
        <main className="flex min-w-0 flex-1 flex-col" aria-label={VIEW_LABEL[view]}>
          {view === 'chat' && (
            <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <ChatFeed />
                <PromptBar />
              </div>
              {hasPinned && <PinnedImagePanel />}
            </div>
          )}
          {view !== 'chat' && (
            <Suspense fallback={<div className="p-8 text-[13px] text-ink-muted">Loading…</div>}>
              {view === 'labs' ? (
                <LabLibrary />
              ) : view === 'resistor' && tools.resistor ? (
                <ResistorTool />
              ) : view === 'capInductor' && tools.capInductor ? (
                <CapInductorTool
                  // Same hand-off as the resistor tool: prefill the composer and go back to the chat.
                  onAskTA={(prompt) => {
                    setDraft(prompt)
                    setView('chat')
                    requestAnimationFrame(() => document.getElementById('composer')?.focus())
                  }}
                  onBack={() => setView('chat')}
                />
              ) : view === 'board' && tools.board ? (
                <BoardTool />
              ) : (
                // The dashboard, or a tool this course's TA turned off.
                <Dashboard />
              )}
            </Suspense>
          )}
        </main>
      </div>
    </div>
  )
}
