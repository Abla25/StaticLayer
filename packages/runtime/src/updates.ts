import type { Env } from './env.ts';
import { json } from './http.ts';
import { requireAdmin } from './auth.ts';
import { RUNTIME_VERSION } from './version.ts';

/**
 * GET /api/admin/updates — check whether a newer StaticLayer release exists.
 *
 * Fetches `UPDATES_URL` (a small JSON manifest on the official site, default
 * `https://abla25.github.io/StaticLayer/updates.json`) and compares its
 * `latest` version with this worker's `RUNTIME_VERSION`. Read-only and safe:
 * it never downloads or applies anything. Applying an update is a re-deploy
 * (the hosted installer preserves existing secrets automatically).
 */

const DEFAULT_UPDATES_URL = 'https://abla25.github.io/StaticLayer/updates.json';

/**
 * The ONLY installer origin the admin UI may link to by default. The manifest
 * is remote input (supply-chain surface): an unvalidated `installerUrl` would
 * let a compromised/changed manifest redirect the operator to a phishing
 * "installer". Operators with a self-hosted installer can extend this via the
 * `INSTALLER_ALLOWED_ORIGINS` var (comma-separated exact origins).
 */
const DEFAULT_INSTALLER_ORIGINS = ['https://staticlayer-installer.staticlayer.workers.dev'];

/** Return a safe https installer URL on an allowlisted origin, else null. */
export function sanitizeInstallerUrl(raw: unknown, env: Env): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  const configured = (env.INSTALLER_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowed = configured.length > 0 ? configured : DEFAULT_INSTALLER_ORIGINS;
  return allowed.includes(parsed.origin) ? parsed.toString() : null;
}

/** Compare two dotted versions ("1.0.0" vs "1.2.3-beta" → -2). */
export function compareVersion(a: string, b: string): number {
  const parse = (s: string): number[] => s.split('.').map((p) => {
    const m = p.match(/^\d+/);
    return m ? Number(m[0]) : 0;
  });
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x - y;
  }
  return 0;
}

interface UpdatesManifest {
  latest?: string;
  date?: string;
  notes?: string;
  installerUrl?: string;
}

export async function handleAdminCheckUpdates(request: Request, env: Env): Promise<Response> {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;

  const url = env.UPDATES_URL?.trim() || DEFAULT_UPDATES_URL;
  let manifest: UpdatesManifest | null = null;
  let error: string | null = null;
  // Bound the fetch: the admin UI must never hang on a slow update host.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`http ${res.status}`);
    manifest = (await res.json()) as UpdatesManifest;
    if (typeof manifest.latest !== 'string') throw new Error('manifest has no latest version');
  } catch (err) {
    error = (err as Error).name === 'AbortError' ? 'update server timed out' : (err as Error).message;
  } finally {
    clearTimeout(timer);
  }

  const latest = manifest?.latest ?? '';
  const updateAvailable = latest !== '' && compareVersion(latest, RUNTIME_VERSION) > 0;

  return json({
    current: RUNTIME_VERSION,
    latest,
    updateAvailable,
    date: manifest?.date ?? null,
    notes: manifest?.notes ?? null,
    // Only a validated https URL on an allowlisted origin reaches the admin
    // UI; anything else becomes null and the UI falls back to the official link.
    installerUrl: sanitizeInstallerUrl(manifest?.installerUrl, env),
    error,
  });
}
