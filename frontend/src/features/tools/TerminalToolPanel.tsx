import { useEffect, useRef } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'

type TerminalMessage =
  | { type: 'ready'; shell?: string; cwd?: string; pid?: number; platform?: string }
  | { type: 'data'; data?: string }
  | { type: 'exit'; exitCode?: number | null; signal?: number | null }
  | { type: 'error'; message?: string }

function terminalSocketUrl(cols: number, rows: number) {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const params = new URLSearchParams({
    cols: String(cols),
    rows: String(rows),
  })

  return `${protocol}//${window.location.host}/api/terminal?${params.toString()}`
}

function socketReady(socket?: WebSocket | null): socket is WebSocket {
  return socket?.readyState === WebSocket.OPEN
}

function cssColor(styles: CSSStyleDeclaration, name: string, fallback: string) {
  return styles.getPropertyValue(name).trim() || fallback
}

function TerminalToolPanel({ active = true }: { active?: boolean }) {
  const terminalHostRef = useRef<HTMLDivElement | null>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const fitAddonRef = useRef<FitAddon | null>(null)
  const socketRef = useRef<WebSocket | null>(null)
  const resizeTimerRef = useRef<number | null>(null)

  useEffect(() => {
    const host = terminalHostRef.current
    if (!host) return undefined

    host.replaceChildren()
    const themeStyles = window.getComputedStyle(host)

    const terminal = new Terminal({
      cursorBlink: true,
      fontFamily: '"Cascadia Mono", Consolas, "Courier New", monospace',
      fontSize: 13,
      lineHeight: 1.25,
      scrollback: 8000,
      theme: {
        background: cssColor(themeStyles, '--terminal-bg', '#ffffff'),
        foreground: cssColor(themeStyles, '--terminal-fg', '#2f3642'),
        cursor: cssColor(themeStyles, '--terminal-cursor', '#1f2937'),
        selectionBackground: cssColor(themeStyles, '--terminal-selection', 'rgba(52, 120, 246, 0.18)'),
      },
    })
    const fitAddon = new FitAddon()
    terminal.loadAddon(fitAddon)
    terminal.open(host)
    fitAddon.fit()
    terminal.focus()

    const socket = new WebSocket(terminalSocketUrl(terminal.cols, terminal.rows))
    terminalRef.current = terminal
    fitAddonRef.current = fitAddon
    socketRef.current = socket

    const sendResize = () => {
      const currentSocket = socketRef.current
      if (!socketReady(currentSocket) || !terminalRef.current || !fitAddonRef.current) return
      fitAddonRef.current.fit()
      currentSocket.send(JSON.stringify({
        type: 'resize',
        cols: terminalRef.current.cols,
        rows: terminalRef.current.rows,
      }))
    }

    const resizeObserver = new ResizeObserver(() => {
      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current)
      }
      resizeTimerRef.current = window.setTimeout(sendResize, 60)
    })

    const dataDisposable = terminal.onData((data) => {
      if (socketReady(socketRef.current)) {
        socketRef.current?.send(JSON.stringify({ type: 'input', data }))
      }
    })

    socket.addEventListener('open', () => {
      sendResize()
    })

    socket.addEventListener('message', (event) => {
      let payload: TerminalMessage | undefined
      try {
        payload = JSON.parse(String(event.data)) as TerminalMessage
      } catch {
        terminal.write(String(event.data))
        return
      }

      if (payload.type === 'ready') {
        return
      }

      if (payload.type === 'data' && payload.data) {
        terminal.write(payload.data)
        return
      }

      if (payload.type === 'exit') {
        terminal.writeln('')
        terminal.writeln(`[process exited with code ${payload.exitCode ?? 'null'}]`)
        return
      }

      if (payload.type === 'error') {
        terminal.writeln('')
        terminal.writeln(`[terminal error] ${payload.message ?? 'Unknown error'}`)
      }
    })

    socket.addEventListener('error', () => {
      terminal.writeln('')
      terminal.writeln('[terminal error] WebSocket connection failed.')
    })

    resizeObserver.observe(host)

    return () => {
      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current)
        resizeTimerRef.current = null
      }
      resizeObserver.disconnect()
      dataDisposable.dispose()
      if (socketReady(socket)) {
        socket.send(JSON.stringify({ type: 'close' }))
      }
      socket.close()
      terminal.dispose()
      if (socketRef.current === socket) socketRef.current = null
      if (terminalRef.current === terminal) terminalRef.current = null
      if (fitAddonRef.current === fitAddon) fitAddonRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!active) return undefined

    const frameId = window.requestAnimationFrame(() => {
      const terminal = terminalRef.current
      const fitAddon = fitAddonRef.current
      const socket = socketRef.current
      if (!terminal || !fitAddon) return

      fitAddon.fit()
      if (socketReady(socket)) {
        socket.send(JSON.stringify({
          type: 'resize',
          cols: terminal.cols,
          rows: terminal.rows,
        }))
      }
      terminal.focus()
    })

    return () => window.cancelAnimationFrame(frameId)
  }, [active])

  return (
    <div className="terminal-tool-panel">
      <div className="terminal-frame" ref={terminalHostRef} />
    </div>
  )
}

export { TerminalToolPanel }
