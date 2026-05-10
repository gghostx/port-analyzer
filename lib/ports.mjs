import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { basename } from "node:path";

const execFileAsync = promisify(execFile);

const PORT_HINTS = new Map([
  [80, "web"],
  [443, "web"],
  [3000, "frontend"],
  [3001, "frontend"],
  [4200, "frontend"],
  [5173, "frontend"],
  [5174, "frontend"],
  [8000, "backend"],
  [8080, "backend"],
  [8081, "backend"],
  [5000, "backend"],
  [5001, "backend"],
  [5432, "database"],
  [5433, "database"],
  [3306, "database"],
  [27017, "database"],
  [6379, "database"],
  [9200, "database"],
  [9300, "database"],
  [5672, "queue"],
  [15672, "queue"],
  [9092, "queue"],
  [11211, "cache"]
]);

const COMMAND_HINTS = [
  { match: /(^|\/)(node|npm|pnpm|yarn|vite|next|astro|nuxt|webpack|parcel|bun|deno)(\s|$)/i, type: "frontend" },
  { match: /(react-scripts|vite|next-server|webpack-dev-server)/i, type: "frontend" },
  { match: /(^|[\/\s])(python|uvicorn|gunicorn|flask|django|fastapi|ruby|rails|puma|java|spring|go|air|cargo|dotnet)(\s|$)/i, type: "backend" },
  { match: /(postgres|postmaster|mysqld|mariadbd|mongod|redis-server|docker.*(postgres|mysql|mongo|redis)|elastic)/i, type: "database" },
  { match: /(rabbitmq|kafka|zookeeper|nats|mosquitto)/i, type: "queue" },
  { match: /(docker|com\.docker)/i, type: "container" }
];

const SYSTEM_COMMANDS = [
  "ControlCenter",
  "rapportd",
  "sharingd",
  "mDNSResponder",
  "AirPlayXPCHelper",
  "identityservicesd",
  "remoted",
  "launchd",
  "replicatord"
];

const APP_ROOT_MARKERS = new Set([
  "Documents",
  "Developer",
  "Projects",
  "Code",
  "Sites",
  "work",
  "workspace"
]);

const NON_HTTP_TYPES = new Set(["database", "queue", "cache"]);
const WEB_TYPES = new Set(["frontend", "backend", "web"]);
const WEB_COMMANDS = /(vite|next|astro|nuxt|webpack|react-scripts|uvicorn|gunicorn|flask|django|fastapi|rails|puma|express|server\.mjs|server\.js)/i;

function execClean(command, args, timeout = 2500) {
  return execFileAsync(command, args, {
    maxBuffer: 8 * 1024 * 1024,
    timeout,
    killSignal: "SIGKILL"
  })
    .then(({ stdout }) => stdout)
    .catch((error) => {
      if (typeof error.stdout === "string" && error.stdout.trim()) return error.stdout;
      return "";
    });
}

function withTimeout(ms) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ms);
  return { controller, timeout };
}

function parseLsofRecords(text) {
  const records = [];
  let process = null;
  let socket = null;

  const flushSocket = () => {
    if (!process || !socket?.name) return;
    records.push({
      pid: process.pid,
      command: process.command,
      protocol: socket.protocol || "unknown",
      name: socket.name
    });
  };

  for (const rawLine of text.split("\n")) {
    if (!rawLine) continue;
    const field = rawLine[0];
    const value = rawLine.slice(1);

    if (field === "p") {
      flushSocket();
      process = { pid: Number(value), command: "" };
      socket = null;
    } else if (field === "c" && process) {
      process.command = value;
    } else if (field === "f") {
      flushSocket();
      socket = {};
    } else if (field === "P" && socket) {
      socket.protocol = value;
    } else if (field === "n" && socket) {
      socket.name = value;
    }
  }

  flushSocket();
  return records;
}

function parseEndpoint(name) {
  const cleaned = name.replace(/\s+\(.*\)$/u, "");
  const local = cleaned.split("->", 1)[0];
  const bracketMatch = local.match(/^\[([^\]]+)\]:(\d+)$/u);
  if (bracketMatch) {
    return { host: bracketMatch[1] || "*", port: Number(bracketMatch[2]) };
  }
  const ipv6Match = local.match(/^\[?([^\]]+)\]?:(\d+)$/u);
  const genericMatch = local.match(/^(.*):(\d+)$/u);
  const match = ipv6Match || genericMatch;
  if (!match) return { host: local || "*", port: null };
  return {
    host: match[1] || "*",
    port: Number(match[2])
  };
}

function friendlyProcessName(commandLine) {
  if (!commandLine) return "";
  const appMatch = commandLine.match(/\/Applications\/([^/]+)\.app/u);
  if (appMatch) return appMatch[1];

  const frameworkAppMatch = commandLine.match(/\/([^/]+)\.app\/Contents\/MacOS\/([^/\s]+)/u);
  if (frameworkAppMatch) return frameworkAppMatch[1];

  const firstToken = commandLine.match(/^\S+/u)?.[0] || "";
  return basename(firstToken) || firstToken;
}

function commandInsights(record) {
  const command = record.commandLine || record.command || "";
  const lower = command.toLowerCase();
  const insights = [];
  let runtime = record.command || "unknown";
  let framework = "";
  let entrypoint = "";

  if (/\buvicorn\b/i.test(command)) {
    runtime = "Python";
    framework = "Uvicorn / FastAPI-ASGI";
    entrypoint = command.match(/uvicorn\s+([^\s]+)/i)?.[1] || "";
  } else if (/\bgunicorn\b/i.test(command)) {
    runtime = "Python";
    framework = "Gunicorn";
    entrypoint = command.match(/gunicorn\s+([^\s]+)/i)?.[1] || "";
  } else if (/\b(flask|django-admin|manage\.py)\b/i.test(command)) {
    runtime = "Python";
    framework = lower.includes("django") || lower.includes("manage.py") ? "Django" : "Flask";
  } else if (/\bvite\b/i.test(command)) {
    runtime = "Node";
    framework = "Vite dev server";
  } else if (/\bnext\b/i.test(command)) {
    runtime = "Node";
    framework = "Next.js";
  } else if (/\bnode\b/i.test(command)) {
    runtime = "Node";
    entrypoint = command.match(/\bnode\s+([^\s]+)/i)?.[1] || "";
  } else if (/com\.docker|docker\.app/i.test(command)) {
    runtime = "Docker";
    framework = "Docker Desktop";
  }

  if (record.parentCommand) insights.push(`Opened by ${record.parentCommand}`);
  if (framework) insights.push(framework);
  if (entrypoint) insights.push(`Entrypoint ${entrypoint}`);

  return {
    runtime,
    framework,
    entrypoint,
    summary: insights.join(" · ") || `Opened by ${record.parentCommand || "launchd/direct"}`
  };
}

function accessCandidates(record) {
  if (record.protocol !== "TCP" || NON_HTTP_TYPES.has(record.type) || record.isSystem) return [];
  if (!WEB_TYPES.has(record.type) && !WEB_COMMANDS.test(`${record.command} ${record.commandLine}`)) return [];

  const localHost = record.host === "*" || record.host === "0.0.0.0" || record.host === "::" ? "127.0.0.1" : record.host;
  const safeHost = localHost.includes(":") && !localHost.startsWith("[") ? `[${localHost}]` : localHost;
  const protocol = record.port === 443 ? "https" : "http";
  const primary = `${protocol}://${safeHost}:${record.port}`;
  const urls = [{ label: "Open in browser", url: primary }];

  if (safeHost === "127.0.0.1") {
    urls.push({ label: "localhost", url: `${protocol}://localhost:${record.port}` });
  }

  return urls;
}

function shouldProbeHttp(record) {
  if (!record.accessUrls?.length) return false;
  if (WEB_TYPES.has(record.type)) return true;
  return WEB_COMMANDS.test(`${record.command} ${record.commandLine}`);
}

async function probeHttp(record) {
  if (!shouldProbeHttp(record)) return { reachable: false, status: null, title: "", contentType: "" };

  const target = record.accessUrls[0].url;
  const { controller, timeout } = withTimeout(900);
  try {
    const response = await fetch(target, {
      signal: controller.signal,
      redirect: "manual",
      headers: { accept: "text/html,application/json;q=0.8,*/*;q=0.1" }
    });
    const contentType = response.headers.get("content-type") || "";
    let title = "";
    if (contentType.includes("text/html")) {
      const text = await response.text();
      title = text.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim().replace(/\s+/g, " ") || "";
    }
    return {
      reachable: true,
      status: response.status,
      title,
      contentType
    };
  } catch {
    return { reachable: false, status: null, title: "", contentType: "" };
  } finally {
    clearTimeout(timeout);
  }
}

async function getProcessDetails(pid) {
  const [psText, cwdText] = await Promise.all([
    execClean("ps", ["-ww", "-p", String(pid), "-o", "pid=", "-o", "ppid=", "-o", "user=", "-o", "stat=", "-o", "args="], 1200),
    execClean("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], 1200)
  ]);

  const psLine = psText.trim().split("\n").at(-1) || "";
  const match = psLine.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s*(.*)$/u);
  const cwd = cwdText
    .split("\n")
    .find((line) => line.startsWith("n"))
    ?.slice(1) || "";

  if (!match) return { pid, ppid: null, user: "", commandLine: "", cwd };

  const ppid = Number(match[2]);
  const parentText = ppid > 1
    ? await execClean("ps", ["-ww", "-p", String(ppid), "-o", "args="], 900)
    : "";
  const parentLine = parentText.trim().split("\n").at(-1) || "";

  return {
    pid,
    ppid,
    user: match[3],
    stat: match[4],
    commandLine: match[5] || "",
    parentCommand: friendlyProcessName(parentLine),
    parentCommandLine: parentLine,
    cwd
  };
}

function pathParts(cwd) {
  return cwd.split("/").filter(Boolean);
}

function inferOwnerApp(record, details, isSystem) {
  const cwd = details.cwd || "";
  const parts = pathParts(cwd);

  if (isSystem) {
    return {
      ownerApp: "macOS System",
      serviceName: record.command,
      ownerKind: "system"
    };
  }

  if (/Docker\.app|com\.docker/i.test(details.commandLine || record.command)) {
    return {
      ownerApp: "Docker",
      serviceName: basename(cwd) || record.command,
      ownerKind: "container"
    };
  }

  const markerIndex = parts.findIndex((part) => APP_ROOT_MARKERS.has(part));
  if (markerIndex >= 0 && parts[markerIndex + 1]) {
    const appName = parts[markerIndex + 1];
    return {
      ownerApp: appName,
      serviceName: parts.at(-1) || appName,
      ownerKind: "project"
    };
  }

  if (cwd && cwd !== "/") {
    return {
      ownerApp: basename(cwd),
      serviceName: basename(cwd),
      ownerKind: "project"
    };
  }

  const commandLine = details.commandLine || record.command || "";
  const appMatch = commandLine.match(/\/Applications\/([^/]+)\.app/u);
  if (appMatch) {
    return {
      ownerApp: appMatch[1],
      serviceName: record.command,
      ownerKind: "application"
    };
  }

  return {
    ownerApp: record.command || `PID ${record.pid}`,
    serviceName: record.command || `PID ${record.pid}`,
    ownerKind: "service"
  };
}

function classify(record, details) {
  const commandText = `${record.command} ${details.commandLine}`;
  const byCommand = COMMAND_HINTS.find((hint) => hint.match.test(commandText));
  const portType = PORT_HINTS.get(record.port);
  const type = byCommand?.type || portType || "service";
  const isSystem = SYSTEM_COMMANDS.some((name) => record.command === name || details.commandLine.endsWith(`/${name}`))
    || details.commandLine.startsWith("/System/Library/")
    || details.commandLine.startsWith("/usr/libexec/");
  const owner = inferOwnerApp(record, details, isSystem);

  return {
    type,
    isSystem,
    ...owner,
    label: owner.serviceName || owner.ownerApp || record.command || `PID ${record.pid}`
  };
}

function mergeSockets(sockets, detailsByPid) {
  const byKey = new Map();

  for (const socket of sockets) {
    const endpoint = parseEndpoint(socket.name);
    if (!endpoint.port) continue;

    const details = detailsByPid.get(socket.pid) || {};
    const record = {
      ...socket,
      ...endpoint,
      ppid: details.ppid ?? null,
      user: details.user || "",
      stat: details.stat || "",
      commandLine: details.commandLine || socket.command,
      parentCommand: details.parentCommand || "",
      parentCommandLine: details.parentCommandLine || "",
      cwd: details.cwd || ""
    };
    const classification = classify(record, details);
    Object.assign(record, classification);
    record.commandInfo = commandInsights(record);
    record.accessUrls = accessCandidates(record);

    const key = `${record.pid}:${record.protocol}:${record.host}:${record.port}`;
    if (!byKey.has(key)) byKey.set(key, record);
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (a.port !== b.port) return a.port - b.port;
    return a.pid - b.pid;
  });
}

export async function listPorts() {
  const [tcpText, udpText] = await Promise.all([
    execClean("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-FpcnPT"], 4000),
    execClean("lsof", ["-nP", "-iUDP", "-FpcnP"], 4000)
  ]);

  const sockets = [...parseLsofRecords(tcpText), ...parseLsofRecords(udpText)];
  const pids = [...new Set(sockets.map((socket) => socket.pid).filter(Boolean))];
  const details = await Promise.all(pids.map(async (pid) => [pid, await getProcessDetails(pid)]));
  const records = mergeSockets(sockets, new Map(details));
  await Promise.all(records.map(async (record) => {
    record.httpProbe = await probeHttp(record);
  }));
  return records;
}

export async function killPid(pid, signal = "SIGTERM") {
  const normalizedPid = Number(pid);
  if (!Number.isInteger(normalizedPid) || normalizedPid <= 0) {
    throw new Error("Invalid PID.");
  }
  if (normalizedPid === process.pid) {
    throw new Error("Refusing to kill this dashboard server.");
  }
  if (!["SIGTERM", "SIGKILL", "SIGINT"].includes(signal)) {
    throw new Error("Unsupported signal.");
  }

  process.kill(normalizedPid, signal);
  return { pid: normalizedPid, signal };
}
