import os from "node:os";
import path from "node:path";

import pty from "node-pty";
import { WebSocketServer } from "ws";

const terminalPathname = "/api/terminal";
const defaultCols = 100;
const defaultRows = 30;

function clampInteger(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function resolveTerminalCwd(workspaceRoot, value) {
  if (typeof value !== "string" || !value.trim()) {
    return workspaceRoot;
  }

  const resolved = path.resolve(workspaceRoot, value);
  const relativePath = path.relative(workspaceRoot, resolved);
  if (relativePath === "" || (!relativePath.startsWith("..") && !path.isAbsolute(relativePath))) {
    return resolved;
  }

  return workspaceRoot;
}

function resolveTerminalShell() {
  const configuredShell = process.env.PANDO_TERMINAL_SHELL?.trim();
  if (configuredShell) {
    return { file: configuredShell, args: [] };
  }

  if (process.platform === "win32") {
    return { file: "powershell.exe", args: [] };
  }

  return { file: process.env.SHELL || "/bin/sh", args: ["-l"] };
}

function sendJson(socket, payload) {
  if (socket.readyState === socket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

function readJson(value) {
  try {
    return JSON.parse(value.toString("utf8"));
  } catch {
    return undefined;
  }
}

function startTerminalSession(socket, request, options) {
  const url = new URL(request.url ?? terminalPathname, "http://127.0.0.1");
  const shell = resolveTerminalShell();
  const cwd = resolveTerminalCwd(options.workspaceRoot, url.searchParams.get("cwd"));
  const cols = clampInteger(url.searchParams.get("cols"), defaultCols, 20, 500);
  const rows = clampInteger(url.searchParams.get("rows"), defaultRows, 5, 200);
  let terminal;

  try {
    terminal = pty.spawn(shell.file, shell.args, {
      name: process.platform === "win32" ? "xterm-256color" : "xterm-color",
      cols,
      rows,
      cwd,
      env: {
        ...process.env,
        PANDO_TERMINAL: "1",
        TERM: process.env.TERM || "xterm-256color",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendJson(socket, { type: "error", message });
    socket.close(1011, "terminal_start_failed");
    return;
  }

  sendJson(socket, {
    type: "ready",
    shell: shell.file,
    cwd,
    pid: terminal.pid,
    platform: os.platform(),
  });

  const dataDisposable = terminal.onData((data) => {
    sendJson(socket, { type: "data", data });
  });

  const exitDisposable = terminal.onExit((event) => {
    sendJson(socket, { type: "exit", exitCode: event.exitCode, signal: event.signal });
    socket.close(1000, "terminal_exit");
  });

  socket.on("message", (message) => {
    const payload = readJson(message);
    if (!payload || typeof payload !== "object") {
      sendJson(socket, { type: "error", message: "Terminal message must be JSON." });
      return;
    }

    if (payload.type === "input" && typeof payload.data === "string") {
      terminal.write(payload.data);
      return;
    }

    if (payload.type === "resize") {
      const nextCols = clampInteger(payload.cols, cols, 20, 500);
      const nextRows = clampInteger(payload.rows, rows, 5, 200);
      terminal.resize(nextCols, nextRows);
      return;
    }

    if (payload.type === "close") {
      socket.close(1000, "terminal_closed");
      return;
    }

    sendJson(socket, { type: "error", message: `Unsupported terminal message: ${String(payload.type)}` });
  });

  socket.on("close", () => {
    dataDisposable.dispose();
    exitDisposable.dispose();
    try {
      terminal.kill();
    } catch {
      // The process may have already exited.
    }
  });
}

export function installTerminalSocket(server, options) {
  const webSocketServer = new WebSocketServer({ noServer: true });

  webSocketServer.on("connection", (socket, request) => {
    startTerminalSession(socket, request, options);
  });

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== terminalPathname) {
      socket.destroy();
      return;
    }

    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit("connection", webSocket, request);
    });
  });

  return webSocketServer;
}
