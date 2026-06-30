import {
  Activity,
  Archive,
  Bot,
  Code2,
  Cpu,
  ExternalLink,
  FolderInput,
  Gauge,
  GitBranch,
  MousePointer2,
  PackagePlus,
  PanelRight,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Smartphone,
  TerminalSquare,
} from 'lucide-react'

export const settingsGroups = [
  {
    title: 'Personal',
    items: [
      { id: 'general', label: 'General', icon: Settings },
      { id: 'profile', label: 'Profile', icon: Bot },
      { id: 'appearance', label: 'Appearance', icon: Sparkles },
      { id: 'configuration', label: 'Configuration', icon: SlidersHorizontal },
      { id: 'personalization', label: 'Personalization', icon: Gauge },
      { id: 'shortcuts', label: 'Keyboard shortcuts', icon: TerminalSquare },
      { id: 'usage', label: 'Usage and billing', icon: Activity },
    ],
  },
  {
    title: 'Integrations',
    items: [
      { id: 'mcp', label: 'MCP servers', icon: PackagePlus },
      { id: 'device-sync', label: '手机到电脑', icon: Smartphone },
      { id: 'browser', label: 'Browser', icon: PanelRight },
      { id: 'computer', label: 'Computer control', icon: MousePointer2 },
    ],
  },
  {
    title: 'Coding',
    items: [
      { id: 'hooks', label: 'Hooks', icon: GitBranch },
      { id: 'connections', label: 'Connections', icon: ExternalLink },
      { id: 'git', label: 'Git', icon: Code2 },
      { id: 'environment', label: 'Environment', icon: Cpu },
      { id: 'worktree', label: 'Worktree', icon: FolderInput },
    ],
  },
  {
    title: 'Archived',
    items: [
      { id: 'archived', label: 'Archived conversations', icon: Archive },
    ],
  },
]
