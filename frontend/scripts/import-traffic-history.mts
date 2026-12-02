#!/usr/bin/env node
// Run from the frontend/ directory (or via `make import-traffic-history`):
//   node --experimental-strip-types scripts/import-traffic-history.mts
//
// Puts older days back on the Daily traffic charts of Admin → Monitoring →
// Frontend (Unique Users, Page Accesses, API Calls, Unique Source IPs). Those
// charts reach back a year, but the live store used to delete each day after
// 90, so the rest of the year exists only in the backups `make
// backup-monitoring` takes every 6 hours: the local archives in BACKUP_DIR and,
// when S3_BUCKET is set, the copies uploaded there (listed and fetched with the
// aws CLI the backup job itself uses).
//
// Every backup holds the 90 days before it was taken, so this reads about one
// a month rather than all of them, and writes every day it finds into
// frontend/data/monitoring-archive.json. The app reads that file for days its
// live store doesn't hold and never writes it, so this is safe to run while the
// site is up and needs no restart. Re-running only adds days; deleting the file
// undoes it. Days recovered this way predate the tier split, so on Unique Users
// they show as "Not tracked".
//
// Environment (a value set here wins over deploy/systemd/monitoring-backup.env,
// the backup timer's config, which is where the server keeps both):
//   S3_BUCKET=s3://...   where the backups are uploaded (unset: local only)
//   BACKUP_DIR=<path>    local backups (default ~/zerogex-monitoring-backups)
//   DRY_RUN=1            report what it would add; write nothing

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadEnvLocal } from './env-local.mts';
import { generateDailyKeys } from '../core/monitoringBucketKeys.ts';
import {
  TRAFFIC_DAILY_DAYS,
  backupTakenAt,
  mergeTrafficDays,
  parseTrafficArchive,
  pickBackups,
  trafficDaysFromStore,
  type DailyTrafficSummary,
  type TrafficArchiveFile,
} from '../core/trafficSeries.ts';

const DAY_MS = 86_400_000;
const BACKUP_SPACING_MS = 30 * DAY_MS;

// The backup timer's config: KEY=VALUE lines, optionally quoted.
function readEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  let text: string;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    console.log(`  ! Couldn't read ${filePath} (${(err as NodeJS.ErrnoException).code ?? err}).`);
    console.log('    Pass S3_BUCKET=s3://... on the command line to include the S3 backups.');
    return {};
  }
  const out: Record<string, string> = {};
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    out[line.slice(0, eq).trim()] = value;
  }
  return out;
}

// "2026-01-01 → 2026-01-31 (31 days)" for each run of consecutive days.
function describeRuns(days: string[]): string[] {
  const sorted = [...days].sort();
  const runs: string[] = [];
  let start = 0;
  for (let i = 1; i <= sorted.length; i++) {
    const contiguous =
      i < sorted.length && Date.parse(`${sorted[i]}T00:00:00Z`) - Date.parse(`${sorted[i - 1]}T00:00:00Z`) === DAY_MS;
    if (contiguous) continue;
    const n = i - start;
    runs.push(n === 1 ? sorted[start] : `${sorted[start]} → ${sorted[i - 1]} (${n} days)`);
    start = i;
  }
  return runs;
}

function readJson(filePath: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

// monitoring.json out of one backup archive, parsed; null when it has none.
function storeFromBackup(archivePath: string): unknown {
  for (const member of ['monitoring.json', './monitoring.json']) {
    try {
      const raw = execFileSync('tar', ['-xzOf', archivePath, member], {
        maxBuffer: 1024 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return JSON.parse(raw.toString('utf8'));
    } catch {
      // Not under this name, or unreadable: try the next, then give up.
    }
  }
  return null;
}

type Backup = { name: string; takenAt: number; localPath: string | null; inS3: boolean };

function main(): number {
  loadEnvLocal();
  const backupEnv = readEnvFile(path.join(process.cwd(), '..', 'deploy', 'systemd', 'monitoring-backup.env'));
  const s3Bucket = (process.env.S3_BUCKET || backupEnv.S3_BUCKET || '').replace(/\/+$/, '');
  const backupDir = process.env.BACKUP_DIR || backupEnv.BACKUP_DIR || path.join(os.homedir(), 'zerogex-monitoring-backups');
  const storePath = process.env.MONITORING_STORE_PATH ?? path.join(process.cwd(), 'data', 'monitoring.json');
  const archivePath =
    process.env.MONITORING_ARCHIVE_PATH ?? path.join(process.cwd(), 'data', 'monitoring-archive.json');
  const dryRun = process.env.DRY_RUN === '1' || process.argv.includes('--dry-run');

  const window = generateDailyKeys(new Date(), TRAFFIC_DAILY_DAYS);
  const firstDay = window[0];
  const liveDays = new Set(Object.keys(trafficDaysFromStore(readJson(storePath))));
  const existing = parseTrafficArchive(readJson(archivePath));
  const missingBefore = window.filter((day) => !liveDays.has(day) && !existing[day]);

  const fromLive = window.filter((day) => liveDays.has(day)).length;
  const fromEarlierImports = window.filter((day) => !liveDays.has(day) && existing[day]).length;
  console.log(`Daily charts: ${firstDay} → ${window.at(-1)} (${window.length} days)`);
  console.log(`  ${fromLive} have live data, ${fromEarlierImports} came from an earlier import, ${missingBefore.length} are empty.`);
  if (missingBefore.length === 0) {
    console.log('Nothing to import: every day of the year already has data.');
    return 0;
  }

  // --- Find the backups -----------------------------------------------------
  const backups = new Map<string, Backup>();
  if (fs.existsSync(backupDir)) {
    for (const name of fs.readdirSync(backupDir)) {
      const takenAt = backupTakenAt(name);
      if (takenAt !== null) backups.set(name, { name, takenAt, localPath: path.join(backupDir, name), inS3: false });
    }
  }
  const localCount = backups.size;
  let s3Count = 0;
  let s3Problem: string | null = null;
  if (s3Bucket) {
    try {
      const listing = execFileSync('aws', ['s3', 'ls', `${s3Bucket}/`], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      for (const line of listing.split('\n')) {
        const name = line.trim().split(/\s+/).at(-1) ?? '';
        const takenAt = backupTakenAt(name);
        if (takenAt === null) continue;
        s3Count += 1;
        const known = backups.get(name);
        if (known) known.inS3 = true;
        else backups.set(name, { name, takenAt, localPath: null, inS3: true });
      }
    } catch (err) {
      const stderr = (err as { stderr?: Buffer | string }).stderr?.toString().trim();
      s3Problem = stderr || (err instanceof Error ? err.message : String(err));
    }
  }
  const s3Note = !s3Bucket ? ' (S3_BUCKET not set, so S3 was not checked)' : s3Problem ? '' : `, ${s3Count} in ${s3Bucket}`;
  console.log(`Backups: ${localCount} in ${backupDir}${s3Note}.`);
  if (s3Problem) console.log(`  ! Couldn't list ${s3Bucket}: ${s3Problem}\n    Going on with the local backups only.`);

  const picked = pickBackups([...backups.values()], Date.parse(`${firstDay}T00:00:00Z`), BACKUP_SPACING_MS);
  if (picked.length === 0) {
    console.log('No backup was taken inside the last year, so there is nothing to recover.');
    return 0;
  }
  console.log(`Reading ${picked.length} of them, about one a month:`);

  // --- Read them --------------------------------------------------------------
  const copies: Array<Record<string, DailyTrafficSummary>> = [];
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'zgx-traffic-import-'));
  try {
    for (const backup of picked.sort((a, b) => a.takenAt - b.takenAt)) {
      let file = backup.localPath;
      if (!file) {
        file = path.join(scratch, backup.name);
        try {
          execFileSync('aws', ['s3', 'cp', `${s3Bucket}/${backup.name}`, file, '--only-show-errors'], {
            stdio: ['ignore', 'ignore', 'pipe'],
          });
        } catch (err) {
          const stderr = (err as { stderr?: Buffer }).stderr?.toString().trim();
          console.log(`  ! ${backup.name}: download failed (${stderr || 'aws s3 cp failed'}); skipped`);
          continue;
        }
      }
      const days = trafficDaysFromStore(storeFromBackup(file));
      if (!backup.localPath) fs.rmSync(file, { force: true });
      const keys = Object.keys(days).sort();
      const where = backup.localPath ? 'local' : 'S3';
      if (keys.length === 0) {
        console.log(`  ! ${backup.name} (${where}): no traffic days in it; skipped`);
        continue;
      }
      console.log(`  ${backup.name} (${where}): ${keys.length} days, ${keys[0]} → ${keys.at(-1)}`);
      copies.push(days);
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }

  // --- Merge and report -------------------------------------------------------
  // Only the days the live store lacks: the live copy of a day wins on the
  // charts anyway, and a backup can hold its newest day only in part.
  const merged = mergeTrafficDays(existing, copies, firstDay);
  for (const day of Object.keys(merged)) if (liveDays.has(day)) delete merged[day];
  const added = missingBefore.filter((day) => merged[day]);
  const stillMissing = window.filter((day) => !liveDays.has(day) && !merged[day]);
  console.log('');
  console.log(added.length > 0 ? `Adds ${added.length} days to the Daily charts:` : 'Adds no days the charts were missing.');
  for (const run of describeRuns(added)) console.log(`  ${run}`);
  if (stillMissing.length > 0) {
    console.log(`Still empty (no backup holds them): ${stillMissing.length} days`);
    for (const run of describeRuns(stillMissing)) console.log(`  ${run}`);
  }

  if (dryRun) {
    console.log('\nDry run: nothing written.');
    return 0;
  }
  if (Object.keys(merged).length === 0) {
    console.log('\nNothing to write.');
    return 0;
  }
  const file: TrafficArchiveFile = { version: 1, importedAt: new Date().toISOString(), days: merged };
  fs.mkdirSync(path.dirname(archivePath), { recursive: true });
  const tmp = `${archivePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(file), 'utf8');
  fs.renameSync(tmp, archivePath);
  console.log(`\nWrote ${archivePath} (${Object.keys(merged).length} days). The charts show them on their next refresh.`);
  return 0;
}

process.exitCode = main();
