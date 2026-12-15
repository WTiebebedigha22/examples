#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { checkIp, loadRanges, loadRegistry } from '@crawlclick/sdk';

/**
 * Parse one nginx/Apache combined log line. The remote address is the first field;
 * the User-Agent is the final quoted field (after the optional Referer).
 */
export function parseCombinedLine(line) {
  const match = /^(\S+)\s+\S+\s+\S+\s+\[([^\]]+)\]\s+"(\S+)\s+(.+?)\s+HTTP\/\d(?:\.\d)?"\s+\d{3}\s+\S+\s+"(?:[^"\\]|\\.)*"\s+"((?:[^"\\]|\\.)*)"\s*$/.exec(line);
  if (!match) return null;
  return { ip: match[1], timestamp: match[2], method: match[3], path: match[4], userAgent: match[5].replaceAll('\\"', '"').replaceAll('\\\\', '\\') };
}

export async function auditLines(lines, { fetch: fetchImpl = globalThis.fetch, onError } = {}) {
  const registry = await loadRegistry({ fetch: fetchImpl });
  const ranges = await loadRanges(registry, { fetch: fetchImpl, onError });
  const agents = new Map();
  let malformed = 0;
  let parsed = 0;
  for await (const line of lines) {
    const entry = parseCombinedLine(line);
    if (!entry) { malformed += 1; continue; }
    parsed += 1;
    const { agent, result } = checkIp(ranges, entry.userAgent, entry.ip);
    if (!agent) continue;
    let row = agents.get(agent.id);
    if (!row) {
      row = { agent: agent.id, hits: 0, ip_range: 0, refuted: 0, 'no-evidence': 0 };
      agents.set(agent.id, row);
    }
    row.hits += 1;
    if (result === 'ip_range' || result === 'refuted' || result === 'no-evidence') row[result] += 1;
  }
  return {
    summary: { parsed, malformed, claimed: [...agents.values()].reduce((sum, row) => sum + row.hits, 0) },
    agents: [...agents.values()].sort((a, b) => a.agent.localeCompare(b.agent)),
  };
}

export async function auditFile(source, options = {}) {
  const input = source === '-' ? process.stdin : createReadStream(source, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  return auditLines(lines, options);
}

function renderTable(report) {
  const columns = ['agent', 'hits', 'ip_range', 'refuted', 'no-evidence'];
  const rows = report.agents.map((row) => columns.map((key) => String(row[key])));
  const widths = columns.map((key, i) => Math.max(key.length, ...rows.map((row) => row[i].length)));
  const line = (values) => values.map((value, i) => value.padEnd(widths[i])).join('  ');
  return [
    line(columns), line(widths.map((width) => '-'.repeat(width))),
    ...rows.map(line),
    '',
    `Parsed: ${report.summary.parsed}  Malformed: ${report.summary.malformed}  Claimed crawler hits: ${report.summary.claimed}`,
  ].join('\n');
}

async function main(argv) {
  const args = argv.filter((arg) => arg !== '--json');
  const json = argv.includes('--json');
  if (args.length !== 1 || args[0] === '--help' || args[0] === '-h') {
    console.error('Usage: node audit.mjs <access.log|-> [--json]');
    process.exitCode = args.length === 1 ? 0 : 2;
    return;
  }
  try {
    const report = await auditFile(args[0], {
      onError: (url, error) => console.error(`range refresh ${url}: ${error.message}`),
    });
    console.log(json ? JSON.stringify(report, null, 2) : renderTable(report));
  } catch (error) {
    console.error(`log audit failed: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
