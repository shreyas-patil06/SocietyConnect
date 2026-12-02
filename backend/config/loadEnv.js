import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

const candidatePaths = Array.from(
  new Set([
    path.join(ROOT_DIR, '.env.local'),
    path.join(ROOT_DIR, '.env'),
    path.join(process.cwd(), '.env.local'),
    path.join(process.cwd(), '.env'),
  ])
);

// Load non-empty local env values without ever overriding hosting platform env vars
for (const envFile of candidatePaths) {
  if (!fs.existsSync(envFile)) continue;
  try {
    const parsed = dotenv.parse(fs.readFileSync(envFile, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      const existing = process.env[key];
      if ((existing === undefined || String(existing).trim() === '') && String(value || '').trim() !== '') {
        process.env[key] = String(value).trim();
      }
    }
  } catch {
    // Ignore unreadable local env file in restricted environments
  }
}
