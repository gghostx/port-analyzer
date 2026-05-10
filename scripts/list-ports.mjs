#!/usr/bin/env node
import { listPorts } from "../lib/ports.mjs";

const json = process.argv.includes("--json");
const ports = await listPorts();

if (json) {
  console.log(JSON.stringify(ports, null, 2));
} else {
  const rows = ports.map((item) => ({
    port: item.port,
    proto: item.protocol,
    type: item.isSystem ? "system" : item.type,
    pid: item.pid,
    app: item.ownerApp,
    command: item.command,
    service: item.serviceName,
    openedBy: item.parentCommand || "launchd/direct",
    url: item.accessUrls?.[0]?.url || "-",
    status: item.httpProbe?.reachable ? item.httpProbe.status : "-",
    cwd: item.cwd || "-"
  }));
  console.table(rows);
}
