import type { FormEvent } from 'react'
import { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  ExternalLink,
  Files,
  Globe2,
  Maximize2,
  MessagesSquare,
  Minimize2,
  PanelRight,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  TerminalSquare,
  X,
} from 'lucide-react'
import type { NavItem } from '../app/appTypes'
import { TerminalToolPanel } from './TerminalToolPanel'

type RightToolId = 'audit' | 'terminal' | 'browser' | 'files' | 'side-chat'

type RightToolItem = NavItem & {
  id: RightToolId
}

type OpenToolSession = {
  id: string
  toolId: RightToolId
  label: string
}

const rightTools: RightToolItem[] = [
  { id: 'audit', label: 'Audit', icon: ShieldCheck },
  { id: 'terminal', label: 'Terminal', icon: TerminalSquare },
  { id: 'browser', label: 'Browser', icon: PanelRight },
  { id: 'files', label: 'Files', icon: Files },
  { id: 'side-chat', label: 'Side chat', icon: MessagesSquare },
]

const toolTabLabel = (tool: RightToolItem) => {
  if (tool.id === 'terminal') return 'powershell.exe'
  return tool.label
}

const normalizeBrowserUrl = (value: string) => {
  const trimmed = value.trim()

  if (!trimmed) return 'about:blank'
  if (/^(https?:|file:|about:)/i.test(trimmed)) return trimmed
  if (/^[\w.-]+\.[a-z]{2,}(?::\d+)?(?:\/.*)?$/i.test(trimmed)) return `https://${trimmed}`

  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`
}

function RightTools({
  collapsed,
  expanded,
  onToggle,
  onExpandToggle,
}: {
  collapsed: boolean
  expanded: boolean
  onToggle: () => void
  onExpandToggle: () => void
}) {
  const [openSessions, setOpenSessions] = useState<OpenToolSession[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const sessionSequenceRef = useRef(0)
  const activeSession = openSessions.find((session) => session.id === activeSessionId)
  const hasOpenSessions = openSessions.length > 0

  const openTool = (tool: RightToolItem) => {
    const existingSession = openSessions.find((session) => session.toolId === tool.id)
    if (existingSession) {
      setActiveSessionId(existingSession.id)
      return
    }

    sessionSequenceRef.current += 1
    const nextSession = {
      id: `${tool.id}-${sessionSequenceRef.current}`,
      toolId: tool.id,
      label: toolTabLabel(tool),
    }
    setOpenSessions((sessions) => [...sessions, nextSession])
    setActiveSessionId(nextSession.id)
  }

  const closeSession = (sessionId: string) => {
    setOpenSessions((sessions) => {
      const closingIndex = sessions.findIndex((session) => session.id === sessionId)
      if (closingIndex < 0) return sessions

      const nextSessions = sessions.filter((session) => session.id !== sessionId)
      if (activeSessionId === sessionId) {
        const nextActive = nextSessions[Math.min(closingIndex, nextSessions.length - 1)]
        setActiveSessionId(nextActive?.id ?? null)
      }

      return nextSessions
    })
  }

  const showToolLauncher = !activeSession

  return (
    <aside
      className={`right-pane ${collapsed ? 'collapsed' : ''} ${expanded ? 'expanded' : ''}`}
      aria-label="Right panel"
    >
      {collapsed ? (
        <button className="right-collapse-button right-collapse-button-collapsed" type="button" aria-label="Expand right panel" onClick={onToggle}>
          <ChevronLeft size={16} />
        </button>
      ) : (
        <>
          <header className="right-header">
            <div className="tool-session-strip" role="tablist" aria-label="Open tools">
              {openSessions.map((session) => {
                const tool = rightTools.find((item) => item.id === session.toolId)
                const Icon = tool?.icon ?? Code2
                const active = session.id === activeSessionId

                return (
                  <button
                    className={`tool-session-tab ${active ? 'active' : ''}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    key={session.id}
                    onClick={() => setActiveSessionId(session.id)}
                  >
                    <Icon size={14} />
                    <span>{session.label}</span>
                    <span
                      className="tool-tab-close"
                      role="button"
                      aria-label={`Close ${session.label}`}
                      tabIndex={0}
                      onClick={(event) => {
                        event.stopPropagation()
                        closeSession(session.id)
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          event.stopPropagation()
                          closeSession(session.id)
                        }
                      }}
                    >
                      <X size={12} />
                    </span>
                  </button>
                )
              })}
              {hasOpenSessions ? (
                <button
                  className={`tool-new-button ${showToolLauncher ? 'active' : ''}`}
                  type="button"
                  aria-label="Open tool"
                  aria-pressed={showToolLauncher}
                  onClick={() => setActiveSessionId(null)}
                >
                  <Plus size={15} />
                </button>
              ) : null}
            </div>
            <div className="right-header-actions">
              <button
                className={`expand-panel-button ${expanded ? 'active' : ''}`}
                type="button"
                aria-label={expanded ? 'Collapse panel' : 'Expand panel'}
                aria-pressed={expanded}
                title={expanded ? 'Collapse panel' : 'Expand panel'}
                onClick={onExpandToggle}
              >
                {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
              <button className="right-collapse-button" type="button" aria-label="Collapse right panel" onClick={onToggle}>
                <ChevronRight size={16} />
              </button>
            </div>
          </header>
          <section className="right-canvas">
            {showToolLauncher ? (
              <div className="tool-stack">
              {rightTools.map((tool) => {
                const Icon = tool.icon
                const opened = openSessions.some((session) => session.toolId === tool.id)

                return (
                  <button
                    className={`tool-button ${opened ? 'open' : ''}`}
                    type="button"
                    key={tool.label}
                    onClick={() => openTool(tool)}
                  >
                    <Icon size={17} />
                    <span>{tool.label}</span>
                    <Code2 size={13} className="tool-hint" />
                  </button>
                )
              })}
              </div>
            ) : null}
            {openSessions.map((session) => (
              <div
                className={`tool-session-panel ${session.id === activeSessionId ? 'active' : ''}`}
                role="tabpanel"
                aria-hidden={session.id !== activeSessionId}
                key={session.id}
              >
                {session.toolId === 'browser' ? (
                  <BrowserToolPanel active={session.id === activeSessionId} />
                ) : session.toolId === 'terminal' ? (
                  <TerminalToolPanel active={session.id === activeSessionId} />
                ) : (
                  <ToolPlaceholder tool={rightTools.find((tool) => tool.id === session.toolId)} />
                )}
              </div>
            ))}
          </section>
        </>
      )}
    </aside>
  )
}

function BrowserToolPanel({ active }: { active: boolean }) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [urlInput, setUrlInput] = useState('')
  const [url, setUrl] = useState('')
  const [frameKey, setFrameKey] = useState(0)
  const hasPage = url.length > 0

  useEffect(() => {
    if (!active) return

    window.requestAnimationFrame(() => inputRef.current?.focus())
  }, [active])

  const go = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault()
    const trimmedUrl = urlInput.trim()

    if (!trimmedUrl) {
      setUrl('')
      window.requestAnimationFrame(() => inputRef.current?.focus())
      return
    }

    setUrl(normalizeBrowserUrl(trimmedUrl))
  }

  const navigateFrame = (direction: 'back' | 'forward') => {
    try {
      if (direction === 'back') iframeRef.current?.contentWindow?.history.back()
      else iframeRef.current?.contentWindow?.history.forward()
    } catch {
      // Cross-origin frames can deny history access.
    }
  }

  return (
    <div className="browser-tool-panel">
      <div className="browser-toolbar">
        <button className="browser-icon-button" type="button" aria-label="Back" disabled={!hasPage} onClick={() => navigateFrame('back')}>
          <ChevronLeft size={15} />
        </button>
        <button className="browser-icon-button" type="button" aria-label="Forward" disabled={!hasPage} onClick={() => navigateFrame('forward')}>
          <ChevronRight size={15} />
        </button>
        <button className="browser-icon-button" type="button" aria-label="Reload" disabled={!hasPage} onClick={() => setFrameKey((value) => value + 1)}>
          <RefreshCw size={14} />
        </button>
        <form className="browser-url-form" onSubmit={go}>
          <Search size={14} />
          <input
            ref={inputRef}
            aria-label="Browser URL"
            value={urlInput}
            placeholder="输入 URL"
            onChange={(event) => setUrlInput(event.target.value)}
          />
        </form>
        <button
          className="browser-icon-button"
          type="button"
          aria-label="Open externally"
          disabled={!hasPage}
          onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
        >
          <ExternalLink size={14} />
        </button>
      </div>
      <div className="browser-frame-shell">
        {hasPage ? (
          <iframe
            key={`${frameKey}:${url}`}
            ref={iframeRef}
            title="Pando browser"
            src={url}
            sandbox="allow-downloads allow-forms allow-popups allow-same-origin allow-scripts"
            referrerPolicy="no-referrer-when-downgrade"
          />
        ) : (
          <div className="browser-empty-state">
            <Globe2 size={56} strokeWidth={1.9} />
            <strong>开始浏览</strong>
            <span>输入 URL 以打开页面</span>
          </div>
        )}
      </div>
      {hasPage ? <p className="browser-note">Some sites block embedded frames. Use the external button if the page refuses to load.</p> : null}
    </div>
  )
}

function ToolPlaceholder({ tool }: { tool?: NavItem }) {
  const Icon = tool?.icon ?? Code2

  return (
    <div className="tool-placeholder">
      <Icon size={22} />
      <strong>{tool?.label ?? 'Tool'}</strong>
      <span>Not wired yet.</span>
    </div>
  )
}

export { RightTools }
