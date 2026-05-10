# Port Analyzer

Port Analyzer is a local macOS dashboard for seeing what is running on your machine, which ports those apps occupy, what command opened them, and where a web service can be opened in the browser.

It was created because killing ports on macOS is still sketchy for day-to-day development. You usually end up running a chain of commands like `lsof -i :8000`, copying a PID, checking whether it is really your backend, and then running `kill -9`. That works, but it is easy to kill the wrong thing, especially when you have a frontend, backend, database, Docker, mobile tooling, and multiple projects running at the same time.

Port Analyzer turns that raw process data into a project-oriented dashboard.

## What It Helps With

- See occupied TCP and UDP ports in one place.
- Group running ports by app or project, such as `Rakshak-private`, Docker, Chrome, or macOS System.
- Understand what opened a port: parent app, command line, runtime, framework, PID, PPID, user, and working directory.
- Open likely web ports directly in the browser.
- Probe local HTTP services and show status/title when available.
- Kill stuck processes with a confirmation step.
- Avoid permanent scanning hangs by timing out slow `lsof`, `ps`, and browser refresh work.

## Why It Exists

Modern local development usually means several processes are alive at once:

- frontend dev servers
- backend APIs
- Docker services
- databases
- mobile tooling like ADB
- framework watchers
- old ports left behind after a crash

macOS gives you the information, but not in a friendly shape. Port Analyzer uses the built-in tools and presents the result as a dashboard so you can make a better decision before killing anything.

## How It Works

The app runs a local Node.js server and a browser UI.

When you refresh the dashboard, the server runs macOS inspection commands:

```bash
lsof -nP -iTCP -sTCP:LISTEN
lsof -nP -iUDP
ps -p <pid>
```

`lsof` tells Port Analyzer which ports are occupied and which PID owns each port. `ps` provides command-line and parent-process details. A second `lsof` lookup reads the process working directory.

The scanner then builds a richer model:

```text
port -> pid -> command -> working directory -> app/project -> service -> category
```

For example, a process in:

```text
/Users/you/Documents/Rakshak-private/services/ai_api
```

can be shown as:

```text
App: Rakshak-private
Service: ai_api
Type: Backend
Runtime: Python
Framework: Uvicorn / FastAPI-ASGI
URL: http://127.0.0.1:8000
```

This is heuristic, not magic. It uses folder structure, known ports, command names, and framework keywords to infer what is running.

## Install

Requirements:

- macOS
- Node.js 20 or newer
- built-in macOS commands `lsof` and `ps`

Clone and run:

```bash
git clone https://github.com/gghostx/port-analyzer.git
cd port-analyzer
npm start
```

Open:

```text
http://127.0.0.1:4317
```

## CLI

```bash
npm run ports
npm run ports:json
```

The CLI shows app/project, service, category, PID, process name, parent app, URL candidates, HTTP status, command line, working directory, user, and port.

## Killing Processes

The UI asks for confirmation before sending a signal.

- `SIGTERM`: graceful stop
- `SIGKILL`: force stop for stuck processes

Be careful with system processes and container runtimes. Port Analyzer marks likely macOS system services separately, but process management always deserves a quick look before clicking kill.

## Limitations

- macOS-focused. Linux and Windows are not supported yet.
- Project/app detection is heuristic.
- Docker container internals are not deeply inspected yet.
- Database names inside containers are not detected yet.
- HTTP probing is intentionally shallow and time-limited.

## License

MIT
