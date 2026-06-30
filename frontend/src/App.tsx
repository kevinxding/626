import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { useState } from 'react'
import './App.css'
import './features/sidebar/sidebar.css'
import './features/chat/chat.css'
import './features/tools/tools.css'
import './features/heartbeat/heartbeat.css'
import './features/plugins/plugins.css'
import './features/settings/settings.css'
import type { ActiveChat, WorkspaceView } from './features/app/appTypes'
import { createSidebarActiveChat } from './features/app/chatIdentity'
import { MainChat } from './features/chat/MainChat'
import { HeartbeatWorkspace } from './features/heartbeat/HeartbeatWorkspace'
import { PluginsWorkspace } from './features/plugins/PluginsWorkspace'
import { LeftSidebar } from './features/sidebar/LeftSidebar'
import { SettingsWorkspace } from './features/settings/SettingsWorkspace'
import { RightTools } from './features/tools/RightTools'

function ResizeHandle({
  disabled,
  label,
  onPointerDown,
}: {
  disabled?: boolean
  label: string
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
}) {
  return (
    <div
      className={`pane-resizer ${disabled ? 'disabled' : ''}`}
      aria-label={label}
      role="separator"
      aria-orientation="vertical"
      onPointerDown={disabled ? undefined : onPointerDown}
    >
      <span className="resize-line" />
    </div>
  )
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

function App() {
  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [rightCollapsed, setRightCollapsed] = useState(false)
  const [rightExpanded, setRightExpanded] = useState(false)
  const [leftWidth, setLeftWidth] = useState(292)
  const [rightWidth, setRightWidth] = useState(292)
  const [rightWidthBeforeExpand, setRightWidthBeforeExpand] = useState(292)
  const [activeChat, setActiveChat] = useState<ActiveChat>(() => createSidebarActiveChat('New chat'))
  const [activeView, setActiveView] = useState<WorkspaceView>('chat')
  const [activeSetting, setActiveSetting] = useState('mcp')

  const getMaxRightWidth = () => {
    const leftPaneWidth = leftCollapsed ? 74 : leftWidth

    return Math.max(240, window.innerWidth - leftPaneWidth)
  }

  const startLeftResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const startX = event.clientX
    const startWidth = leftWidth
    const rightPaneWidth = rightCollapsed ? 0 : rightWidth
    const maxLeftWidth = Math.max(220, Math.min(420, window.innerWidth - rightPaneWidth - 576))

    document.body.classList.add('is-resizing')

    const handleMove = (moveEvent: PointerEvent) => {
      setLeftWidth(clamp(startWidth + moveEvent.clientX - startX, 220, maxLeftWidth))
    }

    const handleUp = () => {
      document.body.classList.remove('is-resizing')
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
    }

    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp, { once: true })
  }

  const startRightResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const startX = event.clientX
    const startWidth = rightWidth
    const maxRightWidth = getMaxRightWidth()

    document.body.classList.add('is-resizing')
    setRightExpanded(false)

    const handleMove = (moveEvent: PointerEvent) => {
      setRightWidth(clamp(startWidth - (moveEvent.clientX - startX), 240, maxRightWidth))
    }

    const handleUp = () => {
      document.body.classList.remove('is-resizing')
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
    }

    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp, { once: true })
  }

  const shellStyle = {
    '--left-width': leftCollapsed ? '74px' : `${leftWidth}px`,
    '--right-width': rightCollapsed ? '0px' : `${rightWidth}px`,
  } as CSSProperties

  const openChat = (chat: ActiveChat) => {
    setActiveChat(chat)
    setActiveView('chat')
  }

  const handleChatTitleUpdate = (chatId: string, threadId: string, title: string) => {
    setActiveChat((currentChat) =>
      currentChat.id === chatId || currentChat.conversationId === threadId
        ? { ...currentChat, title, conversationId: currentChat.conversationId ?? threadId }
        : currentChat,
    )
  }

  const toggleRightCollapsed = () => {
    if (!rightCollapsed) {
      if (rightExpanded) {
        setRightWidth(rightWidthBeforeExpand)
      }

      setRightExpanded(false)
    }

    setRightCollapsed((value) => !value)
  }

  const toggleRightExpanded = () => {
    if (rightExpanded) {
      setRightWidth(rightWidthBeforeExpand)
      setRightExpanded(false)
      return
    }

    setRightWidthBeforeExpand(rightWidth)
    setRightCollapsed(false)
    setRightWidth(getMaxRightWidth())
    setRightExpanded(true)
  }

  return (
    <div className={`app-shell ${rightExpanded && activeView === 'chat' ? 'right-expanded' : ''} ${activeView === 'heartbeat' ? 'heartbeat-active' : ''} ${activeView === 'settings' ? 'settings-active' : ''} ${activeView === 'plugins' ? 'plugins-active' : ''}`} style={shellStyle}>
      <LeftSidebar
        collapsed={leftCollapsed}
        activeChatId={activeChat.id}
        activeView={activeView}
        activeSetting={activeSetting}
        onOpenChat={openChat}
        onOpenHeartbeat={() => setActiveView('heartbeat')}
        onOpenSettings={() => setActiveView('settings')}
        onOpenDeviceSync={() => {
          setActiveSetting('device-sync')
          setActiveView('settings')
        }}
        onCloseSettings={() => setActiveView('chat')}
        onOpenPlugins={() => setActiveView('plugins')}
        onSettingChange={setActiveSetting}
        onToggle={() => setLeftCollapsed((value) => !value)}
      />
      <ResizeHandle disabled={leftCollapsed} label="Adjust left sidebar width" onPointerDown={startLeftResize} />
      {activeView === 'settings' ? (
        <SettingsWorkspace activeSetting={activeSetting} />
      ) : activeView === 'plugins' ? (
        <PluginsWorkspace />
      ) : activeView === 'heartbeat' ? (
        <HeartbeatWorkspace />
      ) : (
        <>
          <MainChat activeChat={activeChat} onChatTitleUpdate={handleChatTitleUpdate} />
          <ResizeHandle disabled={rightCollapsed} label="Adjust right sidebar width" onPointerDown={startRightResize} />
          <RightTools
            collapsed={rightCollapsed}
            expanded={rightExpanded}
            onToggle={toggleRightCollapsed}
            onExpandToggle={toggleRightExpanded}
          />
        </>
      )}
    </div>
  )
}

export default App
