import type { ComponentType } from 'react'

export type IconType = ComponentType<{ size?: number; strokeWidth?: number }>

export type NavItem = {
  id?: string
  label: string
  icon: IconType
}

export type Project = {
  id?: string
  name: string
  chats: ProjectChat[]
}

export type PinnedKind = 'project' | 'chat'

export type PinnedItem = {
  id: string
  kind: PinnedKind
  sourceId?: string
  sourceName: string
  label: string
}

export type ProjectChat = {
  id?: string
  name: string
  pinned: boolean
  created?: boolean
  updatedAtMs?: number
}

export type SidebarChatItem = {
  id?: string
  name: string
  updatedAtMs?: number
}

export type ActiveChat = {
  id: string
  title: string
  conversationId?: string
  projectId?: string
}

export type WorkspaceView = 'chat' | 'heartbeat' | 'settings' | 'plugins'
