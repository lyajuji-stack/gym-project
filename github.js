// Чтение и запись данных в репозиторий через GitHub API.
// Ключ доступа (токен) хранится только в этом браузере.

const DEFAULT_REPO = 'lyajuji-stack/gym-project';
const API = 'https://api.github.com';

export function repo() {
  const saved = localStorage.getItem('gym.repo');
  if (saved) return saved;
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const first = location.pathname.split('/').filter(Boolean)[0];
  if (m && first) return `${m[1]}/${first}`;
  return DEFAULT_REPO;
}

export const token = () => localStorage.getItem('gym.token') || '';
export const setToken = (t) => (t ? localStorage.setItem('gym.token', t.trim()) : localStorage.removeItem('gym.token'));

async function api(path, opts = {}) {
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token()) headers.Authorization = `Bearer ${token()}`;
  if (opts.body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, { cache: 'no-store', ...opts, headers });
  if (!res.ok) {
    const err = new Error(explain(res.status));
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

function explain(status) {
  if (status === 401) return 'Ключ доступа неверный или просрочен. Проверьте его в «Настройках».';
  if (status === 403) return 'GitHub отказал: у ключа нет нужных прав или исчерпан лимит запросов. Добавьте ключ в «Настройках».';
  if (status === 404) return 'Не найдено. Проверьте ключ доступа и название репозитория.';
  if (status === 409 || status === 422) return 'Файл успел измениться. Попробуйте сохранить ещё раз.';
  return `Ошибка GitHub (${status}). Проверьте интернет и попробуйте снова.`;
}

const b64decode = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), (c) => c.charCodeAt(0)));
const b64encode = (str) => {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

export async function getJson(path) {
  try {
    const f = await api(`/repos/${repo()}/contents/${path}`);
    return { data: JSON.parse(b64decode(f.content)), sha: f.sha };
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

export async function listDir(path) {
  try {
    const items = await api(`/repos/${repo()}/contents/${path}`);
    return items.filter((i) => i.type === 'file').map((i) => i.name);
  } catch (e) {
    if (e.status === 404) return [];
    throw e;
  }
}

// Сохраняет JSON: перечитывает файл, применяет изменение и записывает. Повторяет при конфликте.
export async function updateJson(path, change, message) {
  if (!token()) throw new Error('Чтобы сохранять, добавьте ключ доступа в «Настройках».');
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await getJson(path);
    const next = change(cur ? cur.data : null);
    try {
      await api(`/repos/${repo()}/contents/${path}`, {
        method: 'PUT',
        body: JSON.stringify({
          message,
          content: b64encode(JSON.stringify(next, null, 2) + '\n'),
          ...(cur ? { sha: cur.sha } : {}),
        }),
      });
      return next;
    } catch (e) {
      if ((e.status === 409 || e.status === 422) && attempt < 2) continue;
      throw e;
    }
  }
}

// focus: 'upper' | 'lower' | 'full'
export async function runGenerator(focus) {
  if (!token()) throw new Error('Сначала добавьте ключ доступа в «Настройках».');
  await api(`/repos/${repo()}/actions/workflows/generate.yml/dispatches`, {
    method: 'POST',
    body: JSON.stringify({ ref: 'main', inputs: { focus } }),
  });
}

export async function lastRun() {
  const r = await api(`/repos/${repo()}/actions/workflows/generate.yml/runs?per_page=1`);
  return r.workflow_runs?.[0] || null;
}

export async function checkAccess() {
  const r = await api(`/repos/${repo()}`);
  return { name: r.full_name, canPush: !!r.permissions?.push };
}
