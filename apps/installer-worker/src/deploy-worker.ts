/**
 * Hosted installer deploy — same Desired State Engine as the node installer,
 * but with the runtime worker code PRE-BUNDLED (no esbuild at runtime) and
 * secrets generated with the Web Crypto API. Library-first: no process.exit,
 * no prompts, no console output of secret material.
 */

import { CloudflareApiClient } from '@staticlayer/deployment-core/api';
import { describeActions, runEngine } from '@staticlayer/deployment-core/engine';
import type { CliConfig, DesiredState } from '@staticlayer/deployment-core/types';
import { RUNTIME_WORKER_CODE } from './runtime-bundle.ts';

export const INSTALLER_COMPATIBILITY_DATE = '2026-08-26';
export const INSTALLER_CRONS = ['0 3 * * *'];
export const INSTALLER_VARS = {
  POW_DIFFICULTY: 16,
  CHALLENGE_TTL_SECONDS: 300,
  SESSION_TTL_SECONDS: 7200,
  MAX_REQUEST_BYTES: 65536,
  // Comma-separated list of origins allowed to call the API cross-origin.
  // Empty = same-origin only (fail-closed). Set after install in the config.
  ALLOWED_ORIGINS: '',
} as const;
export const INSTALLER_SECRETS = ['ADMIN_SECRET', 'SESSION_SECRET', 'POW_SECRET'] as const;

export interface InstallerInput {
  accountId: string;
  workerName?: string;
  databaseName?: string;
  ratelimitNamespaceId?: string;
  /** Optional Cloudflare Access team — enables "Sign in with Cloudflare" in the admin. */
  cfAccessTeam?: string;
  /** Optional Access Application AUID enforced in the JWT `aud` claim. */
  cfAccessAud?: string;
  /** Optional GitHub OAuth App Client ID — enables "Sign in with GitHub" in the admin. */
  githubClientId?: string;
  /** Optional comma-separated GitHub user ids allowed to sign in (GITHUB_ADMIN_IDS). */
  githubAdminIds?: string;
  /** Optional comma-separated GitHub logins allowed to sign in (GITHUB_ADMIN_LOGINS). */
  githubAdminLogins?: string;
  /** Optional GitHub OAuth App Client Secret — stored as a secret (GITHUB_CLIENT_SECRET). */
  githubClientSecret?: string;
  /** Optional site URL — pre-configures ALLOWED_ORIGINS (CORS) for the widget. */
  siteUrl?: string;
  dryRun: boolean;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/** Normalize a site URL to an origin for the CORS allowlist (e.g. https://x.com). */
export function normalizeSiteUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  let s = raw.trim().replace(/\/$/, '');
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

export function generateSecrets(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of INSTALLER_SECRETS) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    out[name] = bytesToBase64Url(bytes);
  }
  return out;
}

export interface InstallerDeployResult {
  actions: string[];
  alreadyInSync: boolean;
  /** The operator's admin password, returned exactly once after a real apply. */
  adminSecret?: string;
  /** True when the worker was published on *.workers.dev after a real apply. */
  workersDevEnabled?: boolean;
  /** Present when enabling *.workers.dev failed after a real apply. */
  workersDevError?: string;
}

export async function runInstallerDeployWorker(options: {
  accessToken: string;
  input: InstallerInput;
}): Promise<InstallerDeployResult> {
  const workerName = options.input.workerName ?? 'staticlayer';
  const databaseName = options.input.databaseName ?? 'staticlayer';

  const config: CliConfig = {
    accountId: options.input.accountId,
    workerName,
    compatibilityDate: INSTALLER_COMPATIBILITY_DATE,
    crons: INSTALLER_CRONS,
    vars: { ...INSTALLER_VARS },
    d1: { binding: 'DB', databaseName },
    secrets: [...INSTALLER_SECRETS],
    workerEntry: 'packages/runtime/src/index.ts',
  };
  // Guided Cloudflare Access: when the operator provides a team, pre-configure
  // the worker var so the admin login shows "Sign in with Cloudflare".
  const team = options.input.cfAccessTeam?.trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (team) config.vars.CF_ACCESS_TEAM = team;
  const aud = options.input.cfAccessAud?.trim();
  if (aud) config.vars.CF_ACCESS_AUD = aud;
  // Guided GitHub OAuth: when the operator provides a client id + allowlist,
  // pre-configure the vars so the admin login shows "Sign in with GitHub".
  const githubClientId = options.input.githubClientId?.trim();
  if (githubClientId) config.vars.GITHUB_CLIENT_ID = githubClientId;
  const githubAdminIds = options.input.githubAdminIds?.trim();
  if (githubAdminIds) config.vars.GITHUB_ADMIN_IDS = githubAdminIds;
  const githubAdminLogins = options.input.githubAdminLogins?.trim();
  if (githubAdminLogins) config.vars.GITHUB_ADMIN_LOGINS = githubAdminLogins;
  const githubClientSecret = options.input.githubClientSecret?.trim();
  if (githubClientSecret) config.secrets.push('GITHUB_CLIENT_SECRET');
  // Site URL -> CORS allowlist so the widget can call this Worker from the site.
  const siteUrl = normalizeSiteUrl(options.input.siteUrl);
  if (siteUrl) config.vars.ALLOWED_ORIGINS = siteUrl;
  if (options.input.ratelimitNamespaceId) {
    config.ratelimit = {
      binding: 'RATE_LIMITER',
      namespaceId: options.input.ratelimitNamespaceId,
      simple: { limit: 60, period: 60 },
    };
  }

  // Secret values exist only in memory; on a dry-run we pass an empty map and
  // the engine never applies. They flow exclusively into the Bulk Secrets API.
  const secretValues = options.input.dryRun ? {} : generateSecrets();
  if (githubClientSecret) secretValues.GITHUB_CLIENT_SECRET = githubClientSecret;
  const desired: DesiredState = { ...config, workerCode: RUNTIME_WORKER_CODE, secretValues };

  const api = new CloudflareApiClient({ accountId: config.accountId, apiToken: options.accessToken });
  const result = await runEngine(api, desired, {
    dryRun: options.input.dryRun,
    // Force the worker re-deploy in BOTH the plan (dry run) and the apply so
    // the review step truthfully shows that an existing Worker will be
    // overwritten (code + vars + metadata re-deployed; secrets are preserved).
    force: true,
  });

  // Only return the admin password when ADMIN_SECRET itself was ACTUALLY
  // applied (a set-secret action for that exact secret). If the worker already
  // had ADMIN_SECRET but other secrets were missing, the engine skips ADMIN
  // and the newly generated value must NOT be shown — the operator's existing
  // password stays valid.
  const adminSecretActuallyApplied = result.actions.some(
    (a) => a.kind === 'set-secret' && a.secretName === 'ADMIN_SECRET',
  );

  // Publish on *.workers.dev (dedicated subdomain endpoint) after a real apply.
  let workersDevEnabled: boolean | undefined;
  let workersDevError: string | undefined;
  if (!options.input.dryRun) {
    try {
      await api.enableWorkersDev(config.workerName);
      workersDevEnabled = true;
    } catch (err) {
      workersDevEnabled = false;
      workersDevError = (err as Error).message;
      console.error('[installer] enableWorkersDev failed:', workersDevError);
    }
  }

  return {
    actions: describeActions(result.actions),
    alreadyInSync: result.actions.length === 0,
    // The operator's own admin password: returned exactly once, after a real
    // (non-dry-run) deploy, so they can sign in to /admin.html and moderate.
    // It is never stored, never logged, and never sent anywhere except this
    // one response to the browser that ran the deploy. All other secrets stay
    // server-side and flow exclusively into the Bulk Secrets API.
    adminSecret: options.input.dryRun || !adminSecretActuallyApplied ? undefined : secretValues.ADMIN_SECRET,
    workersDevEnabled,
    workersDevError,
  };
}
