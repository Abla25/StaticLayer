/* StaticLayer Web Installer — wizard UI (vanilla JS, textContent only). */
'use strict';

// Embed mode: used inside an iframe on the StaticLayer site. Hide the site
// chrome (nav + footer) so only the wizard itself is visible.
if (new URLSearchParams(location.search).has('embed') || window.self !== window.top) {
  document.body.classList.add('embed');
}

/* Embed mode: tell the host page our real height so the iframe grows with the
   content and never shows an internal scrollbar. Ignored when not embedded. */
function reportEmbedHeight() {
  if (!document.body.classList.contains('embed')) return;
  const h = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ source: 'staticlayer-installer', height: h }, '*');
  }
}

const $ = (id) => document.getElementById(id);

function show(step) {
  for (let i = 1; i <= 4; i++) {
    const sec = $('s' + i);
    const st = document.querySelector(`[data-step="${i}"]`);
    if (sec) sec.classList.toggle('hidden', i !== step);
    if (st) {
      st.classList.toggle('active', i === step);
      st.classList.toggle('done', i < step);
    }
  }
}

function setText(id, text) {
  const el = $(id);
  el.textContent = text;
  el.classList.remove('hidden');
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json' },
    ...options,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

/* ---- Step 1: start (no email needed — self-hosted or hosted) ---- */
$('continue-local').addEventListener('click', () => {
  // Local or hosted: /api/start creates a session without an email. The
  // Cloudflare consent screen (or a pasted token) is the real identity gate.
  window.location.href = '/api/start';
});

/* ---- Step 2: connect (OAuth or API token) ---- */
let accounts = [];

$('connect').addEventListener('click', () => {
  window.location.href = '/api/oauth/start';
});

$('connect-token').addEventListener('click', async () => {
  const token = $('api-token').value.trim();
  if (!token) return;
  try {
    $('connect-token').disabled = true;
    // The token is sent once, validated, kept only in the server session
    // (memory) and cleared after the deploy. Never stored locally.
    await api('/api/token/connect', {
      method: 'POST',
      body: JSON.stringify({ apiToken: token }),
    });
    $('api-token').value = '';
    await refreshMe();
  } catch (err) {
    setText('connect-state', 'Token error: ' + err.message);
  } finally {
    $('connect-token').disabled = false;
  }
});

async function refreshMe() {
  try {
    const me = await api('/api/me');
    if (me.connected && me.accounts.length > 0) {
      accounts = me.accounts;
      show(3);
      const sel = $('account');
      sel.textContent = '';
      for (const a of me.accounts) {
        const opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = a.name;
        sel.appendChild(opt);
      }
    } else if (me.connected) {
      setText('connect-state', 'Connected, but no account is reachable with the granted scopes.');
    } else {
      $('connect').disabled = false;
      setText(
        'connect-state',
        me.email === 'local@dev'
          ? 'Local session ready. Choose a connection method below.'
          : 'Signed in as ' + me.email + '. Choose a connection method below.',
      );
      show(2);
    }
  } catch (err) {
    // No session yet (401) — stay on step 1.
    show(1);
  }
}

/* ---- Step 3: plan + deploy ---- */
async function computePlan() {
  const body = {
    accountId: $('account').value || (accounts[0] && accounts[0].id),
    workerName: $('worker-name').value.trim() || undefined,
    databaseName: $('db-name').value.trim() || undefined,
    ratelimitNamespaceId: $('rl-ns').value.trim() || undefined,
    cfAccessTeam: $('cf-access-team').value.trim() || undefined,
    cfAccessAud: $('cf-access-aud').value.trim() || undefined,
    githubClientId: $('gh-client-id').value.trim() || undefined,
    githubClientSecret: $('gh-client-secret').value.trim() || undefined,
    githubAdminIds: $('gh-admin-ids').value.trim() || undefined,
    siteUrl: $('site-url').value.trim() || undefined,
    dryRun: true,
  };
  const plan = await api('/api/deploy', { method: 'POST', body: JSON.stringify(body) });
  const box = $('plan-result');
  box.classList.remove('hidden');
  box.textContent = '';
  const title = document.createElement('p');
  title.textContent = plan.alreadyInSync
    ? 'Already in sync — no actions needed.'
    : 'Planned actions:';
  title.classList.add('muted');
  box.appendChild(title);
  const ul = document.createElement('ul');
  ul.className = 'plan-list';
  for (const action of plan.actions) {
    const li = document.createElement('li');
    li.textContent = action;
    if (plan.alreadyInSync) li.classList.add('done-item');
    ul.appendChild(li);
  }
  box.appendChild(ul);
  const deployBtn = $('deploy');
  deployBtn.classList.remove('hidden');
  deployBtn.textContent = plan.alreadyInSync ? 'Deploy anyway →' : 'Confirm & Deploy →';
}

$('plan').addEventListener('click', async () => {
  try {
    $('plan').disabled = true;
    await computePlan();
  } catch (err) {
    setText('plan-result', 'Error: ' + err.message);
  } finally {
    $('plan').disabled = false;
  }
});

$('deploy').addEventListener('click', async () => {
  const body = {
    accountId: $('account').value || (accounts[0] && accounts[0].id),
    workerName: $('worker-name').value.trim() || undefined,
    databaseName: $('db-name').value.trim() || undefined,
    ratelimitNamespaceId: $('rl-ns').value.trim() || undefined,
    cfAccessTeam: $('cf-access-team').value.trim() || undefined,
    cfAccessAud: $('cf-access-aud').value.trim() || undefined,
    githubClientId: $('gh-client-id').value.trim() || undefined,
    githubClientSecret: $('gh-client-secret').value.trim() || undefined,
    githubAdminIds: $('gh-admin-ids').value.trim() || undefined,
    siteUrl: $('site-url').value.trim() || undefined,
    dryRun: false,
  };
  try {
    $('deploy').disabled = true;
    const result = await api('/api/deploy', { method: 'POST', body: JSON.stringify(body) });
    show(4);
    // The deployed worker's real endpoint (https://{worker}.{subdomain}.workers.dev).
    if (result.endpointWarning) {
      setText('endpoint-warning', 'Note: ' + result.endpointWarning);
    }
    if (result.endpoint) {
      const adminUrl = result.endpoint + '/admin.html';
      $('admin-url').textContent = adminUrl;
      $('admin-open').href = adminUrl;
      $('admin-console-box').classList.remove('hidden');
      // GitHub sign-in callback (shown even when GitHub wasn't configured —
      // the operator can create the OAuth App now and re-run the installer).
      $('github-callback').textContent = result.endpoint + '/api/admin/github/callback';
      $('github-callback-box').classList.remove('hidden');
      reportEmbedHeight();
    }
    // The operator's admin password is returned exactly once (only on a real
    // deploy where it was actually applied), so they can sign in to
    // /admin.html. It is never stored or logged; all other secrets stay
    // server-side and go straight to Cloudflare via the Bulk Secrets API.
    if (result.adminSecret) {
      $('admin-secret').textContent = result.adminSecret;
      $('admin-secret-box').classList.remove('hidden');
      reportEmbedHeight();
    } else {
      // Update/re-run: secrets were preserved — the password is unchanged.
      $('admin-secret').textContent = 'unchanged — updates preserve your existing admin password';
      $('copy-secret').disabled = true;
      $('admin-secret-box').classList.remove('hidden');
      reportEmbedHeight();
    }
    // Use the site URL (if provided) as the host context in the snippet.
    let hostContext = 'yourdomain.com';
    const siteUrl = $('site-url').value.trim();
    if (siteUrl) {
      hostContext = siteUrl.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    }
    // Correct embed shape: a host <div data-staticlayer> followed by the
    // widget <script>. Escape attribute values so quotes in the operator's
    // own site URL cannot break the snippet.
    const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const snippet = [
      '<!-- StaticLayer — comments -->',
      '<div data-staticlayer',
      `     data-endpoint="${escAttr(result.endpoint)}"`,
      '     data-article-path="/your-article"',
      `     data-host-context="${escAttr(hostContext)}"></div>`,
      `<script src="${escAttr(result.endpoint)}/widget.js" defer></script>`,
    ].join('\n');
    $('snippet').textContent = snippet;
  } catch (err) {
    setText('plan-result', 'Deploy error: ' + err.message);
    $('deploy').disabled = false;
  }
});

$('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('snippet').textContent);
  $('copy').textContent = 'Copied ✓';
});

$('copy-gh').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('github-callback').textContent);
  $('copy-gh').textContent = 'Copied ✓';
  setTimeout(function () { $('copy-gh').textContent = 'Copy callback'; }, 1600);
});

/* ---- Step 3: pick your site from your Cloudflare domains ---- */
$('load-domains').addEventListener('click', async () => {
  const sel = $('site-domains');
  try {
    const data = await api('/api/domains');
    sel.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Select a domain…';
    sel.appendChild(placeholder);
    for (const d of data.domains || []) {
      const o = document.createElement('option');
      o.value = 'https://' + d;
      o.textContent = d;
      sel.appendChild(o);
    }
    sel.classList.remove('hidden');
    sel.focus();
  } catch (err) {
    setText('plan-result', 'Domains: ' + err.message);
  }
});
$('site-domains').addEventListener('change', () => {
  const v = $('site-domains').value;
  if (v) $('site-url').value = v;
});

$('copy-secret').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('admin-secret').textContent);
  $('copy-secret').textContent = 'Copied ✓';
});

/* ---- bootstrap ---- */
(async () => {
  try {
    const meta = await api('/api/meta');
    if (!meta.oauthConfigured) {
      // No real OAuth client configured — only the API-token path can work.
      $('oauth-method').classList.add('hidden');
    }
  } catch {
    /* keep defaults */
  }
  refreshMe();
})();

/* Embed mode: keep the host iframe in sync with our height (step switches,
   plan lists, the admin-password box, window resizes). Debounced. */
let embedResizeTimer = 0;
function scheduleEmbedResize() {
  clearTimeout(embedResizeTimer);
  embedResizeTimer = setTimeout(reportEmbedHeight, 60);
}
window.addEventListener('resize', scheduleEmbedResize);
window.addEventListener('load', scheduleEmbedResize);
if ('MutationObserver' in window && document.body.classList.contains('embed')) {
  new MutationObserver(scheduleEmbedResize).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
  });
}
setTimeout(reportEmbedHeight, 150);
