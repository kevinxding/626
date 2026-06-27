import { useEffect, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Bell,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Filter,
  History,
  HeartPulse,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import type { IconType } from '../app/appTypes'
import {
  createScheduledTask,
  deleteScheduledTask,
  loadHeartbeatSnapshot,
  pauseScheduledTask,
  runScheduledTask,
  setHeartbeatRunning as setHeartbeatRunningBackend,
  type HeartbeatSnapshot,
  type HeartbeatTaskInput,
} from '../../backendApi'

const heartbeatTasks = [
  {
    name: "Daily weather briefing",
    schedule: "Every day 07:30",
    summary: "Fetch weather data and prepare a short briefing",
    target: "Feishu group: Weather briefing",
    icon: Bell,
  },
  {
    name: "Project daily report",
    schedule: "Every day 09:00",
    summary: "Summarize project progress and flag risks",
    target: "PandoShare Agent",
    icon: Calendar,
  },
  {
    name: "Loop health check",
    schedule: "Hourly at minute 00",
    summary: "Check Loop supervisor and replay status",
    target: "Agent Runtime",
    icon: Activity,
  },
  {
    name: "Gateway queue check",
    schedule: "Every 15 minutes",
    summary: "Scan stuck queue items and failed retries",
    target: "Gateway Queue",
    icon: ShieldCheck,
  },
]

const heartbeatHistory = [
  { time: '2026-06-22 11:30:12', status: "success", duration: '18.6s', summary: "Fetched three city weather reports and sent the briefing" },
  { time: '2026-06-22 07:30:11', status: "success", duration: '16.2s', summary: "Fetched three city weather reports and sent the briefing" },
  { time: '2026-06-21 07:30:10', status: "success", duration: '17.4s', summary: "Fetched three city weather reports and sent the briefing" },
  { time: '2026-06-20 07:30:09', status: "failed", duration: '--', summary: "Weather data request timed out" },
]

const heartbeatExceptions = [
  { name: "Project daily report", type: "Run failed", time: '2026-06-22 09:00:15', status: "failed" },
  { name: "Gateway queue check", type: "Task stuck", time: '2026-06-22 10:10:03', status: "stuck" },
]

type HeartbeatSection = 'create' | 'tasks' | 'history' | 'exceptions'

const heartbeatSections: Array<{ id: HeartbeatSection; label: string; icon: IconType }> = [
  { id: 'create', label: "New scheduled task", icon: Plus },
  { id: 'tasks', label: "Scheduled tasks", icon: Calendar },
  { id: 'history', label: "Run history", icon: History },
  { id: 'exceptions', label: "Exceptions and recovery", icon: AlertTriangle },
]


type HeartbeatTask = {
  id?: string
  name: string
  schedule: string
  summary: string
  target: string
  status?: string
  lastRunAt?: string
  nextRunAt?: string
  icon: IconType
}

type HeartbeatHistoryRow = {
  id?: string
  jobId?: string
  runId?: string
  time: string
  status: string
  duration: string
  summary: string
}

type HeartbeatExceptionRow = {
  id?: string
  jobId?: string
  runId?: string
  name: string
  type: string
  time: string
  status: string
}

const heartbeatIconSet = [Bell, Calendar, Activity, ShieldCheck]

const withHeartbeatIcon = (task: Omit<HeartbeatTask, 'icon'>, index: number): HeartbeatTask => ({
  ...task,
  icon: heartbeatIconSet[index % heartbeatIconSet.length] ?? Bell,
})

const heartbeatStatusLabel = (status?: string) => {
  if (status === 'paused') return 'Paused'
  if (status === 'failed') return 'Failed'
  if (status === 'running') return 'Running'
  return 'Enabled'
}

function HeartbeatTaskListContent({
  tasks,
  onRunTask,
  onPauseTask,
  onDeleteTask,
}: {
  tasks: HeartbeatTask[]
  onRunTask: (task: HeartbeatTask) => void
  onPauseTask: (task: HeartbeatTask) => void
  onDeleteTask: (task: HeartbeatTask) => void
}) {
  const selectedTask = tasks[0] ?? heartbeatTasks[0]
  const SelectedIcon = selectedTask.icon

  return (
    <div className="heartbeat-task-list-view">
      <section className="heartbeat-panel heartbeat-task-panel">
        <div className="heartbeat-panel-heading">
          <h2>Scheduled tasks</h2>
          <div className="heartbeat-search"><Search size={14} /><input aria-label="Search tasks" placeholder="Search task name" /></div>
          <button className="heartbeat-icon-button" type="button" aria-label="Filter tasks"><Filter size={15} /></button>
        </div>

        <div className="heartbeat-task-list">
          {tasks.map((task, index) => {
            const TaskIcon = task.icon

            return (
              <button className={index === 0 ? 'heartbeat-task-card active' : 'heartbeat-task-card'} type="button" key={task.id ?? task.name}>
                <div className="heartbeat-task-main">
                  <TaskIcon size={17} />
                  <div><strong>{task.name}</strong><span><Clock size={13} />{task.schedule}</span></div>
                </div>
                <span className="heartbeat-status-pill"><i />{heartbeatStatusLabel(task.status)}</span>
                <MoreHorizontal size={15} className="heartbeat-card-more" />
              </button>
            )
          })}
        </div>

        <div className="heartbeat-panel-footer">
          <span>{`${tasks.length} task(s)`}</span>
          <div><button type="button"><ChevronLeft size={13} /></button><strong>1</strong><button type="button"><ChevronRight size={13} /></button></div>
        </div>
      </section>

      <section className="heartbeat-panel heartbeat-detail-panel">
        <div className="heartbeat-detail-header">
          <div className="heartbeat-detail-title">
            <span className="heartbeat-large-icon"><SelectedIcon size={24} /></span>
            <div>
              <span className="heartbeat-detail-kicker">Task details</span>
              <h2>{selectedTask.name}</h2>
              <span className="heartbeat-status-pill"><i />{heartbeatStatusLabel(selectedTask.status)}</span>
            </div>
          </div>
        </div>

        <div className="heartbeat-detail-grid">
          <div><span>Schedule</span><strong>{selectedTask.schedule}</strong></div>
          <div><span>Status</span><strong className="success-text">{heartbeatStatusLabel(selectedTask.status)}</strong></div>
          <div><span>Action</span><strong>{selectedTask.summary}</strong></div>
          <div><span>Last run</span><strong>{selectedTask.lastRunAt ?? '2026-06-22 07:30:12'}</strong></div>
          <div><span>Target</span><strong>{selectedTask.target}</strong></div>
          <div><span>Next run</span><strong>{selectedTask.nextRunAt ?? '2026-06-23 07:30:00'}</strong></div>
        </div>

        <div className="heartbeat-detail-actions">
          <button className="heartbeat-action primary" type="button" onClick={() => onRunTask(selectedTask)}><Play size={14} />Run now</button>
          <button className="heartbeat-action" type="button" onClick={() => onPauseTask(selectedTask)}><Pause size={14} />Pause task</button>
          <button className="heartbeat-action" type="button"><Edit3 size={14} />Edit</button>
          <button className="heartbeat-action danger" type="button" onClick={() => onDeleteTask(selectedTask)}><Trash2 size={14} />Delete</button>
          <button className="heartbeat-action" type="button"><History size={14} />View history</button>
          <button className="heartbeat-action" type="button"><Play size={14} />View replay</button>
        </div>
      </section>
    </div>
  )
}
function HeartbeatCreateTaskContent({
  onCreateTask,
}: {
  onCreateTask: (input: HeartbeatTaskInput, runNow: boolean) => void
}) {
  const [name, setName] = useState('')
  const [schedule, setSchedule] = useState('')
  const [content, setContent] = useState('')
  const [actionType, setActionType] = useState('system_event')
  const [target, setTarget] = useState('PandoShare Agent')
  const [retryCount, setRetryCount] = useState(3)
  const [retryIntervalMinutes, setRetryIntervalMinutes] = useState(5)

  const resetForm = () => {
    setName('')
    setSchedule('')
    setContent('')
    setActionType('system_event')
    setTarget('PandoShare Agent')
    setRetryCount(3)
    setRetryIntervalMinutes(5)
  }

  const submitTask = (runNow: boolean) => {
    onCreateTask({
      name: name.trim() || 'Untitled task',
      schedule: schedule.trim() || '0 9 * * *',
      content: content.trim() || name.trim() || 'Scheduled task',
      actionType,
      target: target.trim() || 'PandoShare Agent',
      retryCount,
      retryIntervalMinutes,
    }, runNow)
    resetForm()
  }

  return (
    <section className="heartbeat-panel heartbeat-form-panel heartbeat-form-page">
      <h2>New scheduled task</h2>
      <div className="heartbeat-form-grid">
        <label><span>Task name</span><input placeholder="Enter task name" value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label><span>Run mode</span><select defaultValue="time"><option value="time">Run on schedule</option></select></label>
        <label><span>Schedule</span><input placeholder={"0 9 * * *"} value={schedule} onChange={(event) => setSchedule(event.target.value)} /></label>
        <label><span>Task content</span><textarea placeholder="Enter task content" value={content} onChange={(event) => setContent(event.target.value)} /></label>
        <label><span>Action type</span><select value={actionType} onChange={(event) => setActionType(event.target.value)}><option value="system_event">system_event</option><option value="gateway_message">gateway_message</option><option value="remote_trigger">remote_trigger</option><option value="loop_wake">loop_wake</option></select></label>
        <label><span>Target</span><select value={target} onChange={(event) => setTarget(event.target.value)}><option value="PandoShare Agent">PandoShare Agent</option><option value="Gateway Queue">Gateway Queue</option><option value="Agent Runtime">Agent Runtime</option></select></label>
      </div>
      <div className="heartbeat-retry-row"><span>Retry on failure</span><input type="number" value={retryCount} onChange={(event) => setRetryCount(Number(event.target.value) || 0)} /><span>time(s), every</span><input type="number" value={retryIntervalMinutes} onChange={(event) => setRetryIntervalMinutes(Number(event.target.value) || 0)} /><span>minute(s)</span></div>
      <div className="heartbeat-form-actions">
        <button className="heartbeat-action" type="button" onClick={resetForm}>Cancel</button>
        <button className="heartbeat-action" type="button" onClick={() => submitTask(false)}><Save size={14} />Save task</button>
        <button className="heartbeat-action strong" type="button" onClick={() => submitTask(true)}><Play size={14} />Save and run now</button>
      </div>
    </section>
  )
}
function HeartbeatHistoryContent({ rows, onRerun }: { rows: HeartbeatHistoryRow[]; onRerun: (row: HeartbeatHistoryRow) => void }) {
  return (
    <section className="heartbeat-panel heartbeat-history-page">
      <div className="heartbeat-table-title"><h2>Run history</h2></div>
      <table className="heartbeat-table">
        <thead><tr><th>Run time</th><th>Status</th><th>Duration</th><th>Result summary</th><th>Actions</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={(row.id ?? row.time) + '-' + row.status}>
              <td>{row.time}</td>
              <td><span className={row.status === 'success' || row.status === 'completed' ? 'heartbeat-result success' : 'heartbeat-result failed'}>{row.status}</span></td>
              <td>{row.duration}</td>
              <td>{row.summary}</td>
              <td>
                <div className="heartbeat-history-actions">
                  <button type="button">View logs</button>
                  <button type="button">Replay</button>
                  <button type="button" onClick={() => onRerun(row)}>Run again</button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
function HeartbeatExceptionsContent({ items, onRetry }: { items: HeartbeatExceptionRow[]; onRetry: (item: HeartbeatExceptionRow) => void }) {
  return (
    <section className="heartbeat-panel heartbeat-exception-panel heartbeat-exception-page">
      <div className="heartbeat-table-title"><h2>Exceptions and recovery</h2><span>{items.length}</span></div>
      <div className="heartbeat-exception-list">
        {items.map((item) => (
          <article className="heartbeat-exception-card" key={item.id ?? item.name}>
            <div><AlertTriangle size={15} /><strong>{item.name}</strong><span>{item.time}</span></div>
            <div><span className="heartbeat-result failed">{item.type}</span><span className="heartbeat-result stuck">{item.status}</span></div>
            <div className="heartbeat-exception-actions"><button type="button" onClick={() => onRetry(item)}><RotateCcw size={13} />Retry</button><button type="button">Skip this run</button><button type="button">Mark resolved</button><button type="button">Replay</button></div>
          </article>
        ))}
      </div>
    </section>
  )
}
function HeartbeatWorkspace() {
  const [section, setSection] = useState<HeartbeatSection>('tasks')
  const [heartbeatRunning, setHeartbeatRunning] = useState(true)
  const [tasks, setTasks] = useState<HeartbeatTask[]>(heartbeatTasks)
  const [historyRows, setHistoryRows] = useState<HeartbeatHistoryRow[]>(heartbeatHistory)
  const [exceptionRows, setExceptionRows] = useState<HeartbeatExceptionRow[]>(heartbeatExceptions)
  const activeSection = heartbeatSections.find((item) => item.id === section) ?? heartbeatSections[1]

  const applyHeartbeatSnapshot = (snapshot: HeartbeatSnapshot | undefined) => {
    if (!snapshot) {
      return
    }

    if (typeof snapshot.running === 'boolean') {
      setHeartbeatRunning(snapshot.running)
    }

    if (snapshot.tasks && snapshot.tasks.length > 0) {
      setTasks(snapshot.tasks.map((task, index) => withHeartbeatIcon(task, index)))
    }

    if (snapshot.history && snapshot.history.length > 0) {
      setHistoryRows(snapshot.history)
    }

    if (snapshot.exceptions && snapshot.exceptions.length > 0) {
      setExceptionRows(snapshot.exceptions)
    }
  }

  const refreshHeartbeat = async () => {
    applyHeartbeatSnapshot(await loadHeartbeatSnapshot())
  }

  useEffect(() => {
    let active = true

    void loadHeartbeatSnapshot()
      .then((snapshot) => {
        if (active) applyHeartbeatSnapshot(snapshot)
      })
      .catch((loadError) => {
        console.error(loadError)
      })

    return () => {
      active = false
    }
  }, [])

  const toggleHeartbeatRunning = () => {
    const nextRunning = !heartbeatRunning

    setHeartbeatRunning(nextRunning)
    void setHeartbeatRunningBackend(nextRunning).then((updated) => {
      if (updated) {
        void refreshHeartbeat()
      }
    })
  }

  const handleRunTask = (task: HeartbeatTask) => {
    if (!task.id) {
      return
    }

    void runScheduledTask(task.id).then(() => refreshHeartbeat())
  }

  const handlePauseTask = (task: HeartbeatTask) => {
    if (!task.id) {
      return
    }

    void pauseScheduledTask(task.id, task.status !== 'paused').then(() => refreshHeartbeat())
  }

  const handleDeleteTask = (task: HeartbeatTask) => {
    if (!task.id) {
      return
    }

    void deleteScheduledTask(task.id).then((deleted) => {
      if (deleted) {
        setTasks((currentTasks) => currentTasks.filter((currentTask) => currentTask.id !== task.id))
      }
      void refreshHeartbeat()
    })
  }

  const handleCreateTask = (input: HeartbeatTaskInput, runNow: boolean) => {
    void createScheduledTask(input, runNow).then((createdTask) => {
      if (createdTask) {
        setTasks((currentTasks) => [withHeartbeatIcon(createdTask, currentTasks.length), ...currentTasks])
        setSection('tasks')
      }
      void refreshHeartbeat()
    })
  }

  const handleRerunHistory = (row: HeartbeatHistoryRow) => {
    if (row.jobId) {
      void runScheduledTask(row.jobId).then(() => refreshHeartbeat())
    }
  }

  const handleRetryException = (item: HeartbeatExceptionRow) => {
    if (item.jobId) {
      void runScheduledTask(item.jobId).then(() => refreshHeartbeat())
    }
  }

  return (
    <main className="heartbeat-workspace" aria-label="Heartbeat task center">
      <section className="heartbeat-shell heartbeat-settings-shell">
        <aside className="heartbeat-app-nav" aria-label="Heartbeat sections">
          <div className="heartbeat-app-nav-head">
            <div className="heartbeat-title-block">
              <div className="heartbeat-mark"><HeartPulse size={18} /></div>
              <div>
                <h1>Heartbeat task center</h1>
                <span className={heartbeatRunning ? 'heartbeat-live' : 'heartbeat-live paused'}><i />{heartbeatRunning ? "Heartbeat running" : "Heartbeat paused"}</span>
              </div>
            </div>
            <div className="heartbeat-search heartbeat-nav-search"><Search size={14} /><input aria-label="Search heartbeat settings" placeholder="Search heartbeat..." /></div>
          </div>

          <nav className="heartbeat-section-nav">
            {heartbeatSections.map((item) => {
              const Icon = item.icon

              return (
                <button className={section === item.id ? 'heartbeat-section-button active' : 'heartbeat-section-button'} type="button" onClick={() => setSection(item.id)} key={item.id}>
                  <Icon size={16} />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </nav>
        </aside>

        <section className="heartbeat-section-content">
          <header className="heartbeat-topbar heartbeat-section-topbar">
            <div className="heartbeat-content-title">
              <h2>{activeSection.label}</h2>
            </div>
            <div className="heartbeat-actions">
              <button
                className="heartbeat-action primary"
                type="button"
                aria-pressed={!heartbeatRunning}
                onClick={toggleHeartbeatRunning}
              >
                {heartbeatRunning ? <Pause size={14} /> : <Play size={14} />}
                {heartbeatRunning ? "Pause heartbeat" : "Wake now"}
              </button>
              <button className="heartbeat-action" type="button" onClick={() => void refreshHeartbeat()}><RefreshCw size={14} />Refresh</button>
            </div>
          </header>

          <div className="heartbeat-section-body">
            {section === 'create' ? <HeartbeatCreateTaskContent onCreateTask={handleCreateTask} /> : null}
            {section === 'tasks' ? <HeartbeatTaskListContent tasks={tasks} onRunTask={handleRunTask} onPauseTask={handlePauseTask} onDeleteTask={handleDeleteTask} /> : null}
            {section === 'history' ? <HeartbeatHistoryContent rows={historyRows} onRerun={handleRerunHistory} /> : null}
            {section === 'exceptions' ? <HeartbeatExceptionsContent items={exceptionRows} onRetry={handleRetryException} /> : null}
          </div>
        </section>
      </section>
    </main>
  )
}

export { HeartbeatWorkspace }
