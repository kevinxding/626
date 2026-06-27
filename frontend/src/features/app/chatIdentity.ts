import type { ActiveChat } from './appTypes'

export const getSidebarChatId = (chatName: string) => `chat:${chatName}`
export const getProjectChatId = (projectName: string, chatName: string) => `project:${projectName}:${chatName}`

export const getActiveProjectName = (chatId: string) => {
  if (!chatId.startsWith('project:')) {
    return null
  }

  const [, projectName] = chatId.split(':')
  return projectName || null
}

export const createSidebarActiveChat = (chatName: string, conversationId?: string): ActiveChat => ({
  id: getSidebarChatId(conversationId ?? chatName),
  title: chatName,
  conversationId,
})

export const createProjectActiveChat = (
  projectName: string,
  chatName: string,
  conversationId?: string,
  projectId?: string,
): ActiveChat => ({
  id: getProjectChatId(projectName, conversationId ?? chatName),
  title: chatName,
  conversationId,
  projectId,
})
