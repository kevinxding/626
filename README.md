<div align="center">
  <img src="./frontend/src/assets/hero.png" width="220" alt="Pando Agent layered runtime mark" />

  <h1>Pando Agent</h1>

  <p>
    <strong>A local-first agent workspace for PandoShare: chat UI, agent runtime, model-provider routing, approvals, goals, and scheduled automations in one repository.</strong>
  </p>

  <p>
    <img alt="Status: public snapshot" src="https://img.shields.io/badge/status-public%20snapshot-111827?style=flat-square" />
    <img alt="Frontend: React and Vite" src="https://img.shields.io/badge/frontend-React%20%2B%20Vite-2563eb?style=flat-square" />
    <img alt="Backend: Node.js" src="https://img.shields.io/badge/backend-Node.js-15803d?style=flat-square" />
    <img alt="Shell: Tauri ready" src="https://img.shields.io/badge/shell-Tauri%20ready-7c3aed?style=flat-square" />
  </p>
</div>

---

## Overview

Pando Agent is the combined frontend and backend workspace behind a PandoShare agent prototype. It is designed to run locally, keep runtime state on the developer machine, and expose a clean browser UI over a local HTTP API.

This repository is a public development snapshot. It is useful for exploring the product direction, local runtime architecture, and integration surface. It is not packaged as a production release.

## What Is Inside

| Area | What it provides |
| --- | --- |
| Chat workspace | React/Vite UI for conversations, streaming assistant output, attachments, approval mode selection, model selection, side panels, settings, plugins, and heartbeat views. |
| Local agent runtime | Node.js backend that starts agent runs through `QueryEngine`, persists thread data, and streams run events back to the UI. |
| Tool orchestration | Runtime tool registry for local file, shell, PowerShell, grep/glob, web, LSP, REPL, MCP, GUI, goal, task, and scheduling surfaces. |
| Provider management | Local model/provider connection metadata, provider test endpoints, model fetch endpoints, and cached model metadata under `.pandoshare/`. |
| Human approvals | Request/approve/reject flow for tool calls, including request-approval, auto-review, and full-access runtime profiles. |
| Goals and heartbeat | Thread-scoped goals plus a local scheduled automation queue exposed through heartbeat API endpoints. |
| Desktop path | Tauri configuration and icons are included for a desktop shell path, while the current default dev flow is browser-first. |

## Architecture

```mermaid
flowchart LR
  UI["React/Vite UI<br/>frontend/"] --> API["Local HTTP API<br/>backend/src/server/index.js"]
  UI --> Shell["Optional Tauri shell<br/>frontend/src-tauri/"]
  API --> Engine["QueryEngine + agent runtime<br/>backend/src/"]
  Engine --> Tools["Tool registry<br/>files, shell, web, LSP, MCP, GUI"]
  API --> Store["Local runtime state<br/>.pandoshare/"]
  API --> Models["Provider connections<br/>local metadata + model cache"]
  API --> Queue["Heartbeat scheduler<br/>automation queue"]
```

## Repository Layout

| Path | Purpose |
| --- | --- |
| `frontend/` | React 19, TypeScript, Vite UI and optional Tauri desktop shell. |
| `frontend/src/backendApi.ts` | Browser-facing client for the local backend API. |
| `frontend/BACKEND_AGENT_INTEGRATION.md` | Detailed frontend-to-backend contract notes for future integration work. |
| `backend/` | Local Node.js agent runtime, HTTP API, tool registry, stores, durable loop, replay, MCP, GUI, LLM, and automation services. |
| `backend/src/server/index.js` | Main local development API server. |
| `backend/src/QueryEngine.js` | Core agent message execution path. |
| `pandoshare.config.json` | Local runtime permissions, gateway, and MCP server configuration. |
| `.pandoshare/` | Runtime state directory created locally and ignored by Git. |

## Quick Start

### Prerequisites

- Node.js compatible with Vite 8: `20.19+`, `22.12+`, or newer.
- npm.
- Model provider credentials only if you want the agent to call real models.

### Install

```powershell
npm --prefix frontend ci
```

### Run The Full Local Workspace

```powershell
npm run dev
```

Open the UI:

```text
http://127.0.0.1:8765/
```

The backend API listens on:

```text
http://127.0.0.1:3001/
```

### Focused Commands

```powershell
npm run dev:backend
npm run dev:frontend
npm run check:backend
npm run build
npm run check
```

## API Surface

The development server exposes local endpoints for the UI and integration experiments:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Backend health check. |
| `GET /api/workspace` | Workspace snapshot for conversations, projects, pinned items, models, and heartbeat status. |
| `GET /api/models` | Available model groups and metadata. |
| `GET /api/providers/connections` | Local provider connection list. |
| `POST /api/providers/connections/test` | Test a provider connection. |
| `POST /api/providers/connections/fetch-models` | Fetch provider models. |
| `POST /api/conversations` | Create a conversation/thread. |
| `GET /api/conversations/:id/messages` | Load conversation messages. |
| `POST /api/conversations/:id/messages` | Start an agent run from a user message. |
| `GET /api/events` | Server-sent event stream for run events and message deltas. |
| `GET/POST/DELETE /api/threads/:threadId/goal` | Manage a thread-scoped goal. |
| `GET/POST /api/heartbeat/status` | Read or update heartbeat running state. |
| `GET/POST /api/heartbeat/tasks` | List or create scheduled automation tasks. |
| `POST /api/approval/:id` | Answer a pending approval request. |
| `POST /api/runs/:runId/stop` | Stop an active run. |

## Runtime Data And Configuration

Runtime files are written under `.pandoshare/` at the repository root. That directory is intentionally ignored by Git and may contain local thread data, provider connection metadata, model caches, gateway state, and automation queue state.

`pandoshare.config.json` controls the local development defaults:

| Key | Current role |
| --- | --- |
| `permissions.approvalPolicy` | Default approval policy for tool execution. |
| `permissions.sandboxMode` | Default sandbox mode for runs. |
| `permissions.approvalsReviewer` | Default approval reviewer. |
| `gateway.enabled` | Enables the local gateway status path. |
| `mcpServers.dingxu_human_gui` | Defines the local MCP command for GUI-backed human operation experiments. |

Do not commit API keys, tokens, local logs, generated build output, or `.pandoshare/` runtime data.

## Development Notes

- The root package is marked `private`; this repository is not set up for npm publishing.
- `npm run dev` starts the frontend and backend together through `frontend/scripts/start-dev.mjs`.
- `npm run check:backend` runs Node syntax checks for the backend server and gateway entrypoints.
- `npm run build` builds the frontend through TypeScript and Vite.
- Some UI surfaces are intentionally ahead of the backend contract. The integration notes in `frontend/BACKEND_AGENT_INTEGRATION.md` document the intended backend ownership for those surfaces.

## Current Limitations

- This is a public development snapshot, not a production deployment package.
- Local runtime data is not included in the repository.
- Real model execution requires provider credentials and working provider configuration.
- Some settings, plugin, and tool-panel flows are prototype or contract surfaces rather than fully complete product flows.

## Project Principles

This repository should stay small, explicit, and verifiable:

- Add only what the current product/runtime needs.
- Keep code-facing names, paths, config keys, and scripts in English/ASCII.
- Prefer local runtime state over committed generated data.
- State limitations directly instead of implying capabilities that are not implemented.
