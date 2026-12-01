#!/usr/bin/env node
/**
 * Private, read-only CLI hook for Antigravity (or local scripts) to read tasks
 * from a specified Bandwidth task list directly from Firestore REST API v1.
 *
 * Zero external dependencies — uses Node's built-in `crypto` and `fetch`.
 *
 * One-time private setup (never committed — `.secrets/` is gitignored):
 *   1. Firebase Console -> Project Settings -> Service Accounts -> Generate new private key
 *   2. Save the JSON file to: .secrets/firebase-service-account.json
 *      (or set BANDWIDTH_SERVICE_ACCOUNT_PATH / GOOGLE_APPLICATION_CREDENTIALS)
 *
 * Usage:
 *   npm.cmd run read-list -- --lists
 *   npm.cmd run read-list -- --list "Antigravity"
 *   npm.cmd run read-list -- --list "Antigravity" --include-done
 *   npm.cmd run read-list -- --list "Antigravity" --json
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_KEY_PATH = path.join(PROJECT_ROOT, '.secrets', 'firebase-service-account.json');

function parseArgs(argv) {
  const args = {
    listName: '',
    listId: '',
    showLists: false,
    includeDone: false,
    json: false,
    ownerEmail: '',
    keyPath:
      process.env.BANDWIDTH_SERVICE_ACCOUNT_PATH ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      DEFAULT_KEY_PATH,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--list' && argv[i + 1]) {
      args.listName = argv[++i];
    } else if (token === '--list-id' && argv[i + 1]) {
      args.listId = argv[++i];
    } else if (token === '--lists') {
      args.showLists = true;
    } else if (token === '--include-done') {
      args.includeDone = true;
    } else if (token === '--json') {
      args.json = true;
    } else if (token === '--owner' && argv[i + 1]) {
      args.ownerEmail = argv[++i];
    } else if (token === '--key' && argv[i + 1]) {
      args.keyPath = argv[++i];
    } else if (token === '--help' || token === '-h') {
      printUsage();
      process.exit(0);
    }
  }
  return args;
}

function printUsage() {
  console.log(`Bandwidth Private Task-List Reader (read-only)

Usage:
  node scripts/read-bandwidth-list.mjs --lists
  node scripts/read-bandwidth-list.mjs --list "<List Name>" [--include-done] [--json]
  node scripts/read-bandwidth-list.mjs --list-id "<listId>" [--include-done] [--json]

Options:
  --lists           Show all available task lists and their IDs
  --list <name>     Match a task list by name (case-insensitive)
  --list-id <id>    Match a task list by exact Firestore document ID
  --owner <email>   Optional filter to a specific workspace user's lists/tasks
  --include-done    Include completed tasks (default: open todo tasks only)
  --json            Output structured JSON instead of Markdown
  --key <path>      Path to Firebase service account JSON
                    (default: .secrets/firebase-service-account.json)
`);
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getAccessToken(serviceAccount) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const unsignedJwt = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(serviceAccount.private_key));
  const assertion = `${unsignedJwt}.${signature}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OAuth token exchange failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  if (!data.access_token) {
    throw new Error('OAuth token response did not include access_token');
  }
  return data.access_token;
}

export function decodeFirestoreValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    const values = val.arrayValue?.values;
    return Array.isArray(values) ? values.map(decodeFirestoreValue) : [];
  }
  if ('mapValue' in val) {
    return decodeFirestoreFields(val.mapValue?.fields || {});
  }
  return null;
}

export function decodeFirestoreFields(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

function decodeDocument(doc) {
  const name = doc?.name || '';
  const id = name.split('/').pop() || '';
  return {
    id,
    ...decodeFirestoreFields(doc?.fields || {}),
  };
}

async function runFirestoreQuery(projectId, accessToken, structuredQuery) {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/(default)/documents:runQuery`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ structuredQuery }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Firestore query failed (${res.status}): ${errText.slice(0, 240)}`);
  }

  const rows = await res.json();
  if (!Array.isArray(rows)) return [];
  return rows.filter((r) => r && r.document).map((r) => decodeDocument(r.document));
}

function formatTasksMarkdown(list, tasks) {
  const lines = [];
  lines.push(`# Bandwidth List: ${list.name} (${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'})`);
  lines.push('');
  if (tasks.length === 0) {
    lines.push('_No matching tasks found._');
    return lines.join('\n');
  }

  for (const task of tasks) {
    const box = task.status === 'done' ? '[x]' : '[ ]';
    const meta = [];
    if (task.scheduledDate) {
      meta.push(task.scheduledTime ? `${task.scheduledDate} ${task.scheduledTime}` : task.scheduledDate);
    }
    if (typeof task.durationMinutes === 'number') meta.push(`${task.durationMinutes}m`);
    if (task.complexity) meta.push(task.complexity);
    const metaText = meta.length > 0 ? ` _(${meta.join(' · ')})_` : '';
    lines.push(`- ${box} **${task.title || 'Untitled Task'}**${metaText}`);

    if (task.notes && String(task.notes).trim()) {
      const noteLines = String(task.notes)
        .trim()
        .split(/\r?\n/)
        .map((l) => `  > ${l}`);
      lines.push(...noteLines);
    }

    if (Array.isArray(task.subtasks) && task.subtasks.length > 0) {
      for (const st of task.subtasks) {
        lines.push(`  - ${st.done ? '[x]' : '[ ]'} ${st.title || ''}`);
      }
    }
  }
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.showLists && !args.listName && !args.listId) {
    printUsage();
    process.exit(1);
  }

  if (!fs.existsSync(args.keyPath)) {
    console.error(`Service account key not found at: ${args.keyPath}`);
    console.error('');
    console.error('Private 1-time setup:');
    console.error('  1. Open Firebase Console -> Project Settings -> Service Accounts');
    console.error('  2. Click "Generate new private key"');
    console.error(`  3. Save the downloaded JSON file to: ${DEFAULT_KEY_PATH}`);
    console.error('     (This folder is gitignored so your key stays strictly local.)');
    process.exit(2);
  }

  const serviceAccount = JSON.parse(fs.readFileSync(args.keyPath, 'utf8'));
  const projectId = serviceAccount.project_id;
  if (!projectId || !serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error('Invalid Firebase service account JSON (missing project_id, client_email, or private_key).');
  }

  const accessToken = await getAccessToken(serviceAccount);

  let ownerUid = null;
  if (args.ownerEmail) {
    const users = await runFirestoreQuery(projectId, accessToken, {
      from: [{ collectionId: 'users' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'email' },
          op: 'EQUAL',
          value: { stringValue: args.ownerEmail.trim() },
        },
      },
      limit: 1,
    });
    if (users.length === 0) {
      throw new Error(`No Bandwidth user found with email "${args.ownerEmail}".`);
    }
    ownerUid = users[0].id;
  }

  const allLists = await runFirestoreQuery(projectId, accessToken, {
    from: [{ collectionId: 'lists' }],
    limit: 200,
  });

  const filteredLists = ownerUid
    ? allLists.filter((l) => !l.isPrivate || l.ownerId === ownerUid)
    : allLists;

  filteredLists.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  if (args.showLists) {
    if (args.json) {
      console.log(
        JSON.stringify(
          filteredLists.map((l) => ({
            id: l.id,
            name: l.name,
            isPrivate: Boolean(l.isPrivate),
            ownerId: l.ownerId,
          })),
          null,
          2
        )
      );
    } else {
      console.log(`Available Bandwidth lists (${filteredLists.length}):`);
      for (const l of filteredLists) {
        console.log(`- ${l.name} (id: ${l.id}${l.isPrivate ? ', private' : ''})`);
      }
    }
    return;
  }

  const targetList = args.listId
    ? filteredLists.find((l) => l.id === args.listId)
    : filteredLists.find(
        (l) => String(l.name || '').trim().toLowerCase() === args.listName.trim().toLowerCase()
      );

  if (!targetList) {
    const names = filteredLists.map((l) => `"${l.name}"`).join(', ');
    throw new Error(
      `Task list not found. Available lists: ${names || '(none)'}. Run with --lists to inspect.`
    );
  }

  const tasks = await runFirestoreQuery(projectId, accessToken, {
    from: [{ collectionId: 'tasks' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'listId' },
        op: 'EQUAL',
        value: { stringValue: targetList.id },
      },
    },
    limit: 500,
  });

  const matchingTasks = tasks
    .filter((t) => (args.includeDone ? true : t.status !== 'done'))
    .filter((t) => (ownerUid ? !t.isPrivate || t.ownerId === ownerUid || t.assigneeId === ownerUid : true))
    .sort((a, b) => {
      const dateA = a.scheduledDate || '9999-99-99';
      const dateB = b.scheduledDate || '9999-99-99';
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

  if (args.json) {
    console.log(
      JSON.stringify(
        {
          list: { id: targetList.id, name: targetList.name, isPrivate: Boolean(targetList.isPrivate) },
          count: matchingTasks.length,
          tasks: matchingTasks.map((t) => ({
            id: t.id,
            title: t.title,
            notes: t.notes || '',
            status: t.status,
            scheduledDate: t.scheduledDate || null,
            scheduledTime: t.scheduledTime || null,
            durationMinutes: t.durationMinutes ?? null,
            complexity: t.complexity || null,
            subtasks: Array.isArray(t.subtasks) ? t.subtasks : [],
            createdAt: t.createdAt || null,
          })),
        },
        null,
        2
      )
    );
  } else {
    console.log(formatTasksMarkdown(targetList, matchingTasks));
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isDirectRun) {
  main().catch((err) => {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
