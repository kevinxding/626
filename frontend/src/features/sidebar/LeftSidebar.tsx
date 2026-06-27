import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeftRight,
  Folder,
  HeartPulse,
  Laptop,
  Menu,
  MessageSquarePlus,
  MousePointer2,
  MoreHorizontal,
  PackagePlus,
  Pin,
  Plus,
  Search,
  Settings,
  Smartphone,
} from 'lucide-react'
import {
  createConversation,
  createProject,
  loadWorkspaceSnapshot,
  setPinnedItem,
  unsetPinnedItem,
} from '../../backendApi'
import type { ActiveChat, IconType, NavItem, PinnedItem, PinnedKind, Project, ProjectChat, SidebarChatItem, WorkspaceView } from '../app/appTypes'
import { createProjectActiveChat, createSidebarActiveChat, getActiveProjectName, getProjectChatId, getSidebarChatId } from '../app/chatIdentity'
import { settingsGroups } from '../settings/settingsNavigation'

const quickActions: NavItem[] = [
  { label: 'New chat', icon: MessageSquarePlus },
  { label: 'Search', icon: Search },
  { label: 'Plugins', icon: PackagePlus },
]

const moreActions: NavItem[] = [
  { id: 'heartbeat', label: 'Heartbeat', icon: HeartPulse },
  { id: 'loop', label: 'Loop 7*24', icon: Activity },
  { id: 'gui', label: 'GUI automation', icon: MousePointer2 },
]


const initialPinnedItems: PinnedItem[] = []

const projects: Project[] = []

const chats: SidebarChatItem[] = []

const getPinnedId = (kind: PinnedKind, sourceName: string) => `${kind}:${sourceName}`


const createPinnedItem = (kind: PinnedKind, sourceName: string, sourceId?: string): PinnedItem => ({
  id: getPinnedId(kind, sourceId ?? sourceName),
  kind,
  sourceId,
  sourceName,
  label: sourceName,
})

const sortProjectChats = (chatRows: ProjectChat[]) =>
  [...chatRows].sort((firstChat, secondChat) => Number(secondChat.pinned) - Number(firstChat.pinned))

const createNewChatName = (chatNames: string[]) => {
  const newChatCount = chatNames.filter((chatName) => chatName === 'New chat' || chatName.startsWith('New chat ')).length

  return newChatCount === 0 ? 'New chat' : `New chat ${newChatCount + 1}`
}

function SidebarButton({
  item,
  active = false,
  onClick,
}: {
  item: NavItem
  active?: boolean
  onClick?: () => void
}) {
  const Icon = item.icon

  return (
    <button className={active ? 'nav-button active' : 'nav-button'} type="button" onClick={onClick}>
      <Icon size={16} strokeWidth={1.9} />
      <span>{item.label}</span>
    </button>
  )
}

function SectionHeader({
  title,
  showMore = false,
  createLabel,
  createIcon: CreateIcon = Plus,
  onCreate,
  expanded,
  onToggle,
}: {
  title: string
  showMore?: boolean
  createLabel?: string
  createIcon?: IconType
  onCreate?: () => void
  expanded: boolean
  onToggle: () => void
}) {
  const createButtonLabel = createLabel ?? `Create ${title}`

  return (
    <div className="section-header">
      <button
        className={`section-toggle ${expanded ? '' : 'collapsed'}`}
        type="button"
        aria-expanded={expanded}
        aria-label={`${expanded ? 'Collapse' : 'Expand'} ${title}`}
        onClick={onToggle}
      >
        <ChevronDown className="section-chevron" size={13} />
        <span>{title}</span>
      </button>
      {onCreate ? (
        <button
          className="icon-ghost section-create-button"
          type="button"
          aria-label={createButtonLabel}
          title={createButtonLabel}
          onClick={onCreate}
        >
          <CreateIcon size={14} />
        </button>
      ) : null}
      {showMore ? (
        <button className="icon-ghost" type="button" aria-label={`More ${title}`}>
          <MoreHorizontal size={15} />
        </button>
      ) : null}
    </div>
  )
}

function NestedChatRow({
  chat,
  pinned = false,
  created = false,
  active = false,
  onOpenChat,
  onTogglePin,
}: {
  chat: string
  pinned?: boolean
  created?: boolean
  active?: boolean
  onOpenChat: () => void
  onTogglePin: () => void
}) {
  return (
    <div
      className={`nested-chat ${pinned ? 'pinned-chat' : ''} ${created ? 'created-chat' : ''} ${
        active ? 'active-chat' : ''
      }`}
    >
      <button
        className="nested-chat-main"
        type="button"
        aria-label={chat}
        aria-current={active ? 'page' : undefined}
        onClick={onOpenChat}
      >
        <span>{chat}</span>
      </button>
      <div className="nested-chat-actions">
        <button
          className={`icon-ghost nested-pin-button ${pinned ? 'active' : ''}`}
          type="button"
          aria-label={`${chat} ${pinned ? 'unpin' : 'pin'}`}
          aria-pressed={pinned}
          title={pinned ? 'Unpin' : 'Pin'}
          onClick={onTogglePin}
        >
          <Pin size={13} />
        </button>
        <button className="icon-ghost" type="button" aria-label={`More ${chat}`}>
          <MoreHorizontal size={13} />
        </button>
      </div>
    </div>
  )
}

function SidebarChatRow({
  chat,
  pinned,
  active,
  onOpenChat,
  onTogglePin,
  onCreateChat,
}: {
  chat: string
  pinned: boolean
  active: boolean
  onOpenChat: () => void
  onTogglePin: () => void
  onCreateChat: () => void
}) {
  return (
    <div className={`sidebar-chat-row ${pinned ? 'pinned-chat' : ''} ${active ? 'active-chat' : ''}`}>
      <button
        className="sidebar-chat-main"
        type="button"
        aria-label={chat}
        aria-current={active ? 'page' : undefined}
        onClick={onOpenChat}
      >
        <span>{chat}</span>
      </button>
      <div className="sidebar-chat-actions">
        <button
          className={`icon-ghost sidebar-pin-button ${pinned ? 'active' : ''}`}
          type="button"
          aria-label={`${pinned ? 'Unpin' : 'Pin'} ${chat}`}
          aria-pressed={pinned}
          title={pinned ? 'Unpin' : 'Pin'}
          onClick={onTogglePin}
        >
          <Pin size={13} />
        </button>
        <button
          className="icon-ghost sidebar-create-chat"
          type="button"
          aria-label={`Create chat in ${chat}`}
          title="Create chat"
          onClick={onCreateChat}
        >
          <MessageSquarePlus size={13} />
        </button>
        <button className="icon-ghost" type="button" aria-label={`${chat} more`}>
          <MoreHorizontal size={13} />
        </button>
      </div>
    </div>
  )
}

function ProjectBlock({
  project,
  isPinned,
  activeChatId,
  onOpenChat,
  onCreateChat,
  onTogglePin,
  onToggleChatPin,
}: {
  project: Project
  isPinned: boolean
  activeChatId: string
  onOpenChat: (chat: ActiveChat) => void
  onCreateChat: (projectName: string) => void
  onTogglePin: () => void
  onToggleChatPin: (projectName: string, chatName: string) => void
}) {
  const [expanded, setExpanded] = useState(true)

  return (
    <div className={`project-block ${expanded ? '' : 'collapsed'}`}>
      <div className="project-title-row">
        <button
          className="project-title-main"
          type="button"
          aria-expanded={expanded}
          aria-label={`${project.name} ${expanded ? 'collapse' : 'expand'}`}
          onClick={() => setExpanded((value) => !value)}
        >
          <Folder size={15} />
          <span>{project.name}</span>
          <ChevronDown className="project-chevron" size={14} />
        </button>
        <div className="project-actions">
          <button
            className={`icon-ghost project-pin-button ${isPinned ? 'active' : ''}`}
            type="button"
            aria-label={`${project.name} ${isPinned ? 'unpin' : 'pin'}`}
            aria-pressed={isPinned}
            title={isPinned ? 'Unpin' : 'Pin'}
            onClick={onTogglePin}
          >
            <Pin size={14} />
          </button>
          <button
            className="icon-ghost project-create-chat"
            type="button"
            aria-label={`Create chat in ${project.name}`}
            title="Create chat"
            onClick={() => {
              setExpanded(true)
              onCreateChat(project.name)
            }}
          >
            <MessageSquarePlus size={14} />
          </button>
          <button className="icon-ghost" type="button" aria-label={`${project.name} more`}>
            <MoreHorizontal size={14} />
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {expanded ? (
          <motion.div
            className="nested-list"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.16 }}
          >
            {project.chats.map((chat, chatIndex) => (
              <NestedChatRow
                chat={chat.name}
                pinned={chat.pinned}
                created={chat.created}
                active={activeChatId === getProjectChatId(project.name, chat.id ?? chat.name)}
                onOpenChat={() => onOpenChat(createProjectActiveChat(project.name, chat.name, chat.id, project.id))}
                onTogglePin={() => onToggleChatPin(project.name, chat.name)}
                key={`${project.id ?? project.name}:${chat.id ?? chat.name}:${chatIndex}`}
              />
            ))}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}

function SettingsSidebar({
  collapsed,
  activeSetting,
  onSettingChange,
  onBackApp,
}: {
  collapsed: boolean
  activeSetting: string
  onSettingChange: (setting: string) => void
  onBackApp: () => void
}) {
  return (
    <aside className={`left-sidebar settings-sidebar ${collapsed ? 'collapsed' : ''}`} aria-label="Settings navigation">
      <div className="sidebar-inner settings-sidebar-inner">
        <div className="settings-sidebar-top">
          <button className="settings-back-button" type="button" onClick={onBackApp}>
            <ChevronLeft size={16} />
            <span>Back to app</span>
          </button>
          <label className="settings-search-box">
            <Search size={15} />
            <input aria-label="Search settings" placeholder="Search settings..." />
          </label>
        </div>

        <nav className="settings-nav-scroll">
          {settingsGroups.map((group) => (
            <section className="settings-nav-group" key={group.title}>
              <div className="settings-nav-label">{group.title}</div>
              <div className="settings-nav-items">
                {group.items.map((item) => {
                  const Icon = item.icon

                  return (
                    <button
                      className={activeSetting === item.id ? 'settings-nav-item active' : 'settings-nav-item'}
                      type="button"
                      onClick={() => onSettingChange(item.id)}
                      key={item.id}
                    >
                      <Icon size={16} strokeWidth={1.8} />
                      <span>{item.label}</span>
                    </button>
                  )
                })}
              </div>
            </section>
          ))}
        </nav>
      </div>
    </aside>
  )
}

function LeftSidebar({
  collapsed,
  activeChatId,
  activeView,
  activeSetting,
  onOpenChat,
  onOpenHeartbeat,
  onOpenSettings,
  onCloseSettings,
  onOpenPlugins,
  onSettingChange,
  onToggle,
}: {
  collapsed: boolean
  activeChatId: string
  activeView: WorkspaceView
  activeSetting: string
  onOpenChat: (chat: ActiveChat) => void
  onOpenHeartbeat: () => void
  onOpenSettings: () => void
  onCloseSettings: () => void
  onOpenPlugins: () => void
  onSettingChange: (setting: string) => void
  onToggle: () => void
}) {
  const [moreOpen, setMoreOpen] = useState(false)
  const [openSections, setOpenSections] = useState({ pinned: true, projects: true, chats: true })
  const [pinnedItemsState, setPinnedItemsState] = useState<PinnedItem[]>(initialPinnedItems)
  const [projectItems, setProjectItems] = useState<Project[]>(projects)
  const [chatItems, setChatItems] = useState(chats)

  useEffect(() => {
    let active = true

    const refreshWorkspace = () => {
      void loadWorkspaceSnapshot()
        .then((snapshot) => {
          if (!active || !snapshot) {
            return
          }

          if (snapshot.projects) {
            setProjectItems(
              snapshot.projects.map((project) => ({
                id: project.id,
                name: project.name,
                chats: project.chats.map((chat) => ({
                  id: chat.id,
                  name: chat.name,
                  pinned: Boolean(chat.pinned),
                })),
              })),
            )
          }

          if (snapshot.chats) {
            setChatItems(snapshot.chats.map((chat) => ({ id: chat.id, name: chat.name })))
          }

          if (snapshot.pinnedItems) {
            setPinnedItemsState(
              snapshot.pinnedItems.map((item) => ({
                id: item.id,
                kind: item.kind,
                sourceId: item.sourceId,
                sourceName: item.sourceName,
                label: item.label,
              })),
            )
          }
        })
        .catch(() => undefined)
    }

    refreshWorkspace()
    window.addEventListener('pando:workspace-updated', refreshWorkspace)

    return () => {
      active = false
      window.removeEventListener('pando:workspace-updated', refreshWorkspace)
    }
  }, [])

  const isGlobalPinned = (kind: PinnedKind, sourceName: string, sourceId?: string) =>
    pinnedItemsState.some((item) => item.id === getPinnedId(kind, sourceId ?? sourceName))

  const toggleGlobalPin = (kind: PinnedKind, sourceName: string, sourceId?: string) => {
    const pinId = getPinnedId(kind, sourceId ?? sourceName)
    const isPinned = pinnedItemsState.some((item) => item.id === pinId)

    setOpenSections((currentSections) => ({ ...currentSections, pinned: true }))
    setPinnedItemsState((currentItems) =>
      isPinned
        ? currentItems.filter((item) => item.id !== pinId)
        : [createPinnedItem(kind, sourceName, sourceId), ...currentItems],
    )

    if (isPinned) {
      void unsetPinnedItem(sourceId ?? pinId)
      return
    }

    void setPinnedItem({
      kind: kind === 'project' ? 'project' : 'conversation',
      id: sourceId,
      title: sourceName,
    })
  }

  const createSidebarProject = async () => {
    setOpenSections((currentSections) => ({ ...currentSections, projects: true }))

    const nextProjectNumber = projectItems.filter((project) => project.name.startsWith('Project X')).length + 1
    const fallbackName = nextProjectNumber === 1 ? 'Project X' : `Project X${nextProjectNumber}`
    const backendProject = await createProject(fallbackName)
    const nextProject = backendProject
      ? {
          id: backendProject.id,
          name: backendProject.name,
          chats: backendProject.chats.map((chat) => ({ id: chat.id, name: chat.name, pinned: Boolean(chat.pinned) })),
        }
      : { name: fallbackName, chats: [] }

    setProjectItems((currentProjects) => [nextProject, ...currentProjects])
    window.dispatchEvent(new Event('pando:workspace-updated'))
  }

  const createSidebarChat = async () => {
    setOpenSections((currentSections) => ({ ...currentSections, chats: true }))

    const nextChatName = createNewChatName(chatItems.map((chat) => chat.name))
    const backendChat = await createConversation({ title: nextChatName, scope: { type: 'global' } })
    const chatName = backendChat?.name ?? nextChatName

    setChatItems((currentChats) => [{ id: backendChat?.id, name: chatName }, ...currentChats])
    onOpenChat(createSidebarActiveChat(chatName, backendChat?.id))
    window.dispatchEvent(new Event('pando:workspace-updated'))
  }

  const createProjectChat = async (projectName: string) => {
    const targetProject = projectItems.find((project) => project.name === projectName)

    if (!targetProject) {
      return
    }

    setOpenSections((currentSections) => ({ ...currentSections, pinned: true, projects: true }))

    const nextChatName = createNewChatName(targetProject.chats.map((chat) => chat.name))
    const backendChat = await createConversation({
      title: nextChatName,
      scope: { type: 'project', projectId: targetProject.id, projectName },
    })
    const chatName = backendChat?.name ?? nextChatName
    const nextChat = { id: backendChat?.id, name: chatName, pinned: false, created: true }

    setProjectItems((currentProjects) =>
      currentProjects.map((project) =>
        project.name === projectName
          ? {
              ...project,
              chats: sortProjectChats([nextChat, ...project.chats]),
            }
          : project,
      ),
    )
    onOpenChat(createProjectActiveChat(projectName, chatName, backendChat?.id, targetProject.id))
    window.dispatchEvent(new Event('pando:workspace-updated'))
  }

  const createContextChat = () => {
    const projectName = getActiveProjectName(activeChatId)

    if (projectName) {
      createProjectChat(projectName)
      return
    }

    createSidebarChat()
  }

  const toggleProjectChatPin = (projectName: string, chatName: string) => {
    setProjectItems((currentProjects) =>
      currentProjects.map((project) => {
        if (project.name !== projectName) {
          return project
        }

        const targetChat = project.chats.find((chat) => chat.name === chatName)

        if (!targetChat) {
          return project
        }

        const nextPinned = !targetChat.pinned
        const updatedTarget = { ...targetChat, pinned: nextPinned }
        const otherChats = project.chats.filter((chat) => chat.name !== chatName)
        const chats = nextPinned ? [updatedTarget, ...otherChats] : sortProjectChats([...otherChats, updatedTarget])

        return { ...project, chats }
      }),
    )
  }

  const toggleSection = (section: 'pinned' | 'projects' | 'chats') => {
    setOpenSections((currentSections) => ({
      ...currentSections,
      [section]: !currentSections[section],
    }))
  }

  if (activeView === 'settings') {
    return (
      <SettingsSidebar
        collapsed={collapsed}
        activeSetting={activeSetting}
        onSettingChange={onSettingChange}
        onBackApp={onCloseSettings}
      />
    )
  }

  return (
    <aside className={`left-sidebar ${collapsed ? 'collapsed' : ''}`} aria-label="Main navigation">
      <div className="sidebar-inner">
        <div className="sidebar-top">
          <div className="brand-row">
            <div className="brand-group">
              <div className="brand-mark">
                <Bot size={17} />
              </div>
              <div className="brand-copy">
                <strong>PandoShare</strong>
              </div>
            </div>
            <button
              className="collapse-button"
              type="button"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={onToggle}
            >
              {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
            </button>
          </div>

          <nav className="quick-actions">
            {quickActions.map((item, index) => (
              <SidebarButton
                item={item}
                active={activeView === 'plugins' && index === 2}
                onClick={index === 0 ? createContextChat : index === 2 ? onOpenPlugins : undefined}
                key={item.label}
              />
            ))}
            <div className="more-action-wrap">
              <button
                className={`nav-button more-trigger ${moreOpen ? 'active' : ''}`}
                type="button"
                aria-expanded={moreOpen}
                aria-label="More apps"
                onClick={() => setMoreOpen((value) => !value)}
              >
                <Menu size={16} strokeWidth={1.9} />
                <span>More</span>
              </button>

              <AnimatePresence>
                {moreOpen ? (
                  <motion.div
                    className="more-app-menu"
                    initial={{ opacity: 0, x: -6, scale: 0.98 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={{ opacity: 0, x: -6, scale: 0.98 }}
                    transition={{ duration: 0.16 }}
                  >
                    {moreActions.map((item) => {
                      const Icon = item.icon
                      const isHeartbeat = item.id === 'heartbeat'

                      return (
                        <button
                          className={activeView === 'heartbeat' && isHeartbeat ? 'more-app-item active' : 'more-app-item'}
                          type="button"
                          key={item.label}
                          onClick={isHeartbeat ? () => {
                            setMoreOpen(false)
                            onOpenHeartbeat()
                          } : undefined}
                        >
                          <Icon size={17} strokeWidth={1.8} />
                          <span>{item.label}</span>
                        </button>
                      )
                    })}
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          </nav>
        </div>

        <div className="sidebar-scroll">
          <SectionHeader title="Pinned" expanded={openSections.pinned} onToggle={() => toggleSection('pinned')} />
          <AnimatePresence initial={false}>
            {openSections.pinned ? (
              <motion.div
                className="list-group collapsible-section"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.16 }}
              >
                {pinnedItemsState.map((item) => {
                  if (item.kind === 'project') {
                    const pinnedProject = projectItems.find((project) => project.name === item.sourceName)

                    if (!pinnedProject) {
                      return null
                    }

                    return (
                      <ProjectBlock
                        project={pinnedProject}
                        isPinned
                        activeChatId={activeChatId}
                        onOpenChat={onOpenChat}
                        onCreateChat={createProjectChat}
                        onTogglePin={() => toggleGlobalPin('project', pinnedProject.name, pinnedProject.id)}
                        onToggleChatPin={toggleProjectChatPin}
                        key={item.id}
                      />
                    )
                  }

                  return (
                    <SidebarChatRow
                      chat={item.sourceName}
                      pinned
                      active={activeChatId === getSidebarChatId(item.sourceId ?? item.sourceName)}
                      onOpenChat={() => onOpenChat(createSidebarActiveChat(item.sourceName, item.sourceId))}
                      onTogglePin={() => toggleGlobalPin('chat', item.sourceName, item.sourceId)}
                      onCreateChat={createSidebarChat}
                      key={item.id}
                    />
                  )
                })}
              </motion.div>
            ) : null}
          </AnimatePresence>

          <SectionHeader
            title="Projects"
            showMore
            createLabel="New project"
            onCreate={createSidebarProject}
            expanded={openSections.projects}
            onToggle={() => toggleSection('projects')}
          />
          <AnimatePresence initial={false}>
            {openSections.projects ? (
              <motion.div
                className="project-list collapsible-section"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.16 }}
              >
                {projectItems
                  .filter((project) => !isGlobalPinned('project', project.name, project.id))
                  .map((project, projectIndex) => (
                    <ProjectBlock
                      project={project}
                      isPinned={isGlobalPinned('project', project.name, project.id)}
                      activeChatId={activeChatId}
                      onOpenChat={onOpenChat}
                      onCreateChat={createProjectChat}
                      onTogglePin={() => toggleGlobalPin('project', project.name, project.id)}
                      onToggleChatPin={toggleProjectChatPin}
                      key={`${project.id ?? project.name}:${projectIndex}`}
                    />
                  ))}
              </motion.div>
            ) : null}
          </AnimatePresence>

          <SectionHeader
            title="Chats"
            showMore
            createLabel="New chat"
            createIcon={MessageSquarePlus}
            onCreate={createSidebarChat}
            expanded={openSections.chats}
            onToggle={() => toggleSection('chats')}
          />
          <AnimatePresence initial={false}>
            {openSections.chats ? (
              <motion.div
                className="list-group collapsible-section"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.16 }}
              >
                {chatItems
                  .filter((chat) => !isGlobalPinned('chat', chat.name, chat.id))
                  .map((chat, chatIndex) => (
                    <SidebarChatRow
                      chat={chat.name}
                      pinned={isGlobalPinned('chat', chat.name, chat.id)}
                      active={activeChatId === getSidebarChatId(chat.id ?? chat.name)}
                      onOpenChat={() => onOpenChat(createSidebarActiveChat(chat.name, chat.id))}
                      onTogglePin={() => toggleGlobalPin('chat', chat.name, chat.id)}
                      onCreateChat={createSidebarChat}
                      key={`${chat.id ?? chat.name}:${chatIndex}`}
                    />
                  ))}
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>

        <div className="sidebar-footer">
          <button className="footer-split" type="button" aria-label="Settings" onClick={onOpenSettings}>
            <Settings size={16} />
          </button>
          <button className="footer-split sync-button" type="button" aria-label="Device sync">
            <Smartphone size={15} />
            <ChevronsLeftRight size={15} />
            <Laptop size={15} />
          </button>
        </div>
      </div>
    </aside>
  )
}

export { LeftSidebar }
