const state = {
  ports: [],
  filter: "all",
  query: "",
  selected: null,
  serverPid: null,
  refreshId: 0,
  refreshAbort: null
};

const els = {
  grid: document.querySelector("#appsGrid"),
  empty: document.querySelector("#emptyState"),
  scanMeta: document.querySelector("#scanMeta"),
  total: document.querySelector("#totalCount"),
  projects: document.querySelector("#projectCount"),
  danger: document.querySelector("#dangerCount"),
  refresh: document.querySelector("#refreshButton"),
  search: document.querySelector("#searchInput"),
  segments: document.querySelectorAll(".segment"),
  dialog: document.querySelector("#killDialog"),
  killSummary: document.querySelector("#killSummary")
};

function typeForFilter(item) {
  if (item.isSystem) return "system";
  return item.type;
}

function categoryLabel(item) {
  const type = typeForFilter(item);
  if (type === "container") return "Container";
  if (type === "database") return "Database";
  if (type === "frontend") return "Frontend";
  if (type === "backend") return "Backend";
  if (type === "system") return "System";
  if (type === "queue") return "Queue";
  if (type === "cache") return "Cache";
  return "Service";
}

function searchableText(item) {
  return [
    item.port,
    item.protocol,
    item.type,
    item.pid,
    item.command,
    item.label,
    item.ownerApp,
    item.serviceName,
    item.ownerKind,
    item.cwd,
    item.commandLine,
    item.commandInfo?.summary,
    item.accessUrls?.map((link) => link.url).join(" "),
    item.httpProbe?.title,
    item.parentCommandLine,
    item.user
  ].join(" ").toLowerCase();
}

function matches(item) {
  const filter = typeForFilter(item);
  if (state.filter !== "all" && filter !== state.filter) return false;
  return searchableText(item).includes(state.query.toLowerCase());
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function groupKey(item) {
  return `${item.ownerKind || "service"}:${item.ownerApp || item.label || item.command}`;
}

function groupPorts(ports) {
  const groups = new Map();
  for (const item of ports) {
    const key = groupKey(item);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        name: item.ownerApp || item.label || item.command,
        kind: item.ownerKind || "service",
        items: []
      });
    }
    groups.get(key).items.push(item);
  }

  return Array.from(groups.values()).sort((a, b) => {
    const aSystem = a.items.every((item) => item.isSystem);
    const bSystem = b.items.every((item) => item.isSystem);
    if (aSystem !== bSystem) return Number(aSystem) - Number(bSystem);
    const priority = { project: 0, container: 1, database: 2, application: 3, service: 4, system: 5 };
    const aPriority = priority[a.kind] ?? 4;
    const bPriority = priority[b.kind] ?? 4;
    if (aPriority !== bPriority) return aPriority - bPriority;
    return a.name.localeCompare(b.name);
  });
}

function groupSummary(group) {
  const ports = group.items.map((item) => item.port);
  const categories = [...new Set(group.items.map(categoryLabel))];
  const pids = [...new Set(group.items.map((item) => item.pid))];
  const directories = [...new Set(group.items.map((item) => item.cwd).filter(Boolean))];
  const launcher = group.items.find((item) => item.parentCommand || item.parentCommandLine);

  return {
    ports,
    categories,
    pids,
    directories,
    launcher: launcher?.parentCommand || launcher?.parentCommandLine || "launchd/direct"
  };
}

function renderStats(visibleGroups) {
  els.total.textContent = state.ports.length;
  els.projects.textContent = visibleGroups.length;
  els.danger.textContent = state.ports.filter((item) => item.isSystem).length;
}

function renderPortRow(item) {
  const filterType = typeForFilter(item);
  const disableKill = item.pid === state.serverPid;
  const launchedBy = item.parentCommand || "launchd/direct";
  const location = item.cwd || item.host || "-";
  const links = item.accessUrls || [];
  const probe = item.httpProbe || {};
  const probeLabel = probe.reachable
    ? `${probe.status || "OK"}${probe.title ? ` · ${probe.title}` : ""}`
    : links.length ? "No HTTP response" : "No browser link";
  const primaryUrl = links[0]?.url || "";
  const commandInfo = item.commandInfo || {};

  return `
    <div class="portRow">
      <div class="portCell">
        <strong>${escapeHtml(item.port)}</strong>
        <span>${escapeHtml(item.protocol)} ${escapeHtml(item.host)}</span>
      </div>
      <div class="serviceCell">
        <span class="badge ${escapeHtml(filterType)}">${escapeHtml(categoryLabel(item))}</span>
        <strong>${escapeHtml(item.serviceName || item.label)}</strong>
        <span>${escapeHtml(item.command)}</span>
      </div>
      <div class="detailCell">
        <strong>${escapeHtml(commandInfo.runtime || item.command)}</strong>
        <span title="${escapeHtml(commandInfo.summary || item.commandLine)}">${escapeHtml(commandInfo.summary || item.commandLine)}</span>
        <small>PID ${escapeHtml(item.pid)} · PPID ${escapeHtml(item.ppid || "-")} · opened by ${escapeHtml(launchedBy)}</small>
        <details class="commandDetails">
          <summary>Command</summary>
          <code>${escapeHtml(item.commandLine)}</code>
          ${item.parentCommandLine ? `<small>Parent: ${escapeHtml(item.parentCommandLine)}</small>` : ""}
        </details>
      </div>
      <div class="accessCell">
        <div class="linkRow">
          ${links.map((link) => `<a href="${escapeHtml(link.url)}" target="_blank" rel="noreferrer">${escapeHtml(link.label)}</a>`).join("")}
        </div>
        ${primaryUrl ? `<span class="urlText" title="${escapeHtml(primaryUrl)}">${escapeHtml(primaryUrl)}</span>` : ""}
        <small title="${escapeHtml(probeLabel)}">${escapeHtml(probeLabel)}</small>
      </div>
      <div class="pathCell" title="${escapeHtml(location)}">${escapeHtml(location)}</div>
      <button class="danger kill" data-pid="${escapeHtml(item.pid)}" ${disableKill ? "disabled" : ""} type="button">Kill</button>
    </div>
  `;
}

function renderGroup(group) {
  const summary = groupSummary(group);
  const dominant = typeForFilter(group.items[0]);
  const portText = summary.ports.slice(0, 7).join(", ");
  const morePorts = summary.ports.length > 7 ? ` +${summary.ports.length - 7}` : "";
  const primaryDir = summary.directories[0] || "No working directory";

  return `
    <article class="appCard ${group.items.some((item) => item.isSystem) ? "systemCard" : ""}">
      <header class="appHeader">
        <div class="appTitle">
          <span class="appIcon ${escapeHtml(dominant)}">${escapeHtml(group.name.slice(0, 1).toUpperCase())}</span>
          <div>
            <h2>${escapeHtml(group.name)}</h2>
            <p>${escapeHtml(group.kind)} · ${escapeHtml(summary.categories.join(", "))}</p>
          </div>
        </div>
        <div class="appNumbers">
          <strong>${escapeHtml(summary.ports.length)}</strong>
          <span>ports</span>
        </div>
      </header>

      <div class="appMeta">
        <div><span>Ports</span><strong>${escapeHtml(portText)}${escapeHtml(morePorts)}</strong></div>
        <div><span>Processes</span><strong>${escapeHtml(summary.pids.join(", "))}</strong></div>
        <div><span>Opened by</span><strong>${escapeHtml(summary.launcher)}</strong></div>
        <div class="wide"><span>Location</span><strong title="${escapeHtml(primaryDir)}">${escapeHtml(primaryDir)}</strong></div>
      </div>

      <div class="portsList">
        ${group.items.map(renderPortRow).join("")}
      </div>
    </article>
  `;
}

function render() {
  const visible = state.ports.filter(matches);
  const groups = groupPorts(visible);
  els.empty.hidden = groups.length > 0;
  renderStats(groups);
  els.grid.innerHTML = groups.map(renderGroup).join("");

  document.querySelectorAll(".kill").forEach((button) => {
    button.addEventListener("click", () => openKillDialog(Number(button.dataset.pid)));
  });
}

async function refresh() {
  const refreshId = state.refreshId + 1;
  state.refreshId = refreshId;
  state.refreshAbort?.abort();
  state.refreshAbort = new AbortController();
  const timeout = window.setTimeout(() => state.refreshAbort.abort(), 10000);

  els.refresh.disabled = true;
  els.refresh.textContent = "Scanning...";
  els.scanMeta.textContent = "Scanning local ports...";
  try {
    const response = await fetch("/api/ports", { signal: state.refreshAbort.signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Scan failed");
    if (refreshId !== state.refreshId) return;
    state.ports = data.ports;
    state.serverPid = data.serverPid;
    els.scanMeta.textContent = `Last scan ${new Date(data.scannedAt).toLocaleTimeString()} · dashboard PID ${data.serverPid}`;
    render();
  } catch (error) {
    if (refreshId === state.refreshId) {
      els.scanMeta.textContent = error.name === "AbortError"
        ? "Scan timed out. Refresh again after the killed app finishes shutting down."
        : error.message;
    }
  } finally {
    window.clearTimeout(timeout);
    if (refreshId === state.refreshId) {
      els.refresh.disabled = false;
      els.refresh.textContent = "Refresh";
    }
  }
}

function openKillDialog(pid) {
  const item = state.ports.find((port) => port.pid === pid);
  if (!item) return;
  state.selected = item;
  els.killSummary.textContent = `${item.ownerApp || item.label} · ${item.command} on ${item.protocol} port ${item.port}, PID ${item.pid}. Opened by ${item.parentCommand || "launchd/direct"}.`;
  els.dialog.showModal();
}

async function killSelected(signal) {
  if (!state.selected) return;
  const response = await fetch("/api/kill", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pid: state.selected.pid, signal })
  });
  const data = await response.json();
  if (!response.ok) {
    alert(data.error || "Unable to kill process");
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, 350));
  await refresh();
}

els.refresh.addEventListener("click", refresh);
els.search.addEventListener("input", (event) => {
  state.query = event.target.value;
  render();
});

els.segments.forEach((button) => {
  button.addEventListener("click", () => {
    els.segments.forEach((segment) => segment.classList.remove("active"));
    button.classList.add("active");
    state.filter = button.dataset.filter;
    render();
  });
});

els.dialog.addEventListener("close", () => {
  const action = els.dialog.returnValue;
  if (action === "term") killSelected("SIGTERM");
  if (action === "kill") killSelected("SIGKILL");
  state.selected = null;
});

refresh();
