import { schemaSvg } from './schema.js';
import * as gh from './github.js';

const PHOTO = (db, n) => `https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/${db}/${n}.jpg`;
const app = document.getElementById('app');
let catalog = [];
let byId = {};

// ---------- утилиты ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (d) => {
  const s = new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const fmtRest = (sec) => (sec >= 60 ? `${Math.floor(sec / 60)}${sec % 60 ? `:${String(sec % 60).padStart(2, '0')}` : ''} мин` : `${sec} с`);
const firstNum = (s) => (String(s).match(/\d+/) || [''])[0];

function toast(msg, bad = false) {
  document.querySelectorAll('.toast').forEach((x) => x.remove());
  const t = document.createElement('div');
  t.className = `toast${bad ? ' bad' : ''}`;
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 3500);
}

function loading(text = 'Загружаю…') {
  app.innerHTML = `<div class="center muted">${text}</div>`;
}

function errorView(e) {
  app.innerHTML = `<div class="card"><h2>Не получилось загрузить</h2><p>${esc(e.message)}</p>
    <p><a class="btn" href="#/settings">Открыть настройки</a></p></div>`;
}

// «2026-12-21-10» должно идти после «2026-12-21-9».
const idKey = (id) => { const [y, m, d, n] = id.split('-'); return `${y}-${m}-${d}-${String(n || 1).padStart(4, '0')}`; };

async function workoutIds() {
  const names = await gh.listDir('data/workouts');
  return names.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).sort((a, b) => (idKey(a) < idKey(b) ? 1 : -1));
}

// ---------- картинка упражнения ----------
function media(ex, small = false) {
  const photo = ex.db
    ? `<div class="photo"><img loading="lazy" src="${PHOTO(ex.db, 0)}" alt="" onerror="this.parentNode.remove()">
       <img loading="lazy" class="f2" src="${PHOTO(ex.db, 1)}" alt="" onerror="this.remove()"></div>`
    : '';
  return `<div class="media${small ? ' small' : ''}">${photo}<div class="schema-box">${schemaSvg(ex.pat)}</div></div>`;
}

function howTo(ex) {
  return `<details class="how"><summary>Как выполнять</summary><p>${esc(ex.how)}</p><p class="muted">Мышцы: ${esc(ex.muscles)}</p></details>`;
}

// ---------- тренировка ----------
function emptyLog(w) {
  return {
    warmupDone: false,
    cooldownDone: false,
    rpe: null,
    comment: '',
    exercises: w.exercises.map((ex) => ({
      exerciseId: ex.exerciseId,
      feel: null,
      sets: Array.from({ length: ex.sets }, () => ({ weightKg: ex.weightKg ?? '', reps: '', done: false })),
    })),
  };
}

const draftKey = (id) => `gym.draft.${id}`;

// ---------- выбор: верх / низ / всё тело ----------
const FOCUS = {
  upper: { icon: '💪', name: 'Верх тела', hint: 'грудь, спина, плечи, руки' },
  lower: { icon: '🦵', name: 'Низ тела', hint: 'ноги, ягодицы, пресс' },
  full: { icon: '🏋️', name: 'Всё тело', hint: 'понемногу на все мышцы' },
};
const PENDING = 'gym.pending';
const todayStr = () => new Date().toLocaleDateString('en-CA'); // ГГГГ-ММ-ДД
let viewSeq = 0; // меняется при каждом переходе, чтобы остановить ожидание на старом экране

async function renderToday() {
  const pending = JSON.parse(localStorage.getItem(PENDING) || 'null');
  if (pending && Date.now() - pending.since < 10 * 60 * 1000) return renderWaiting(pending);
  localStorage.removeItem(PENDING);
  loading();
  let unfinished = null;
  try {
    const ids = await workoutIds();
    if (ids[0]?.startsWith(todayStr())) {
      const w = (await gh.getJson(`data/workouts/${ids[0]}.json`))?.data;
      if (w && !w.log) unfinished = w;
    }
  } catch (e) { return errorView(e); }

  app.innerHTML = `
    <h1>Что тренируем сегодня?</h1>
    ${unfinished ? `<a class="card link continue" href="#/w/${unfinished.id}">
      <div class="muted">Начатая сегодня тренировка</div><b>Продолжить: ${esc(unfinished.title)}</b></a>
      <p class="muted">или выбери новую:</p>` : ''}
    ${Object.entries(FOCUS).map(([k, f]) => `<button class="choice" data-focus="${k}">
      <span class="choice-icon">${f.icon}</span><span><b>${f.name}</b><span class="muted">${f.hint}</span></span></button>`).join('')}
    <p class="muted center small">5–6 упражнений по 3–4 подхода, с разминкой и заминкой. Составляется за 1–3 минуты.</p>`;
  app.onclick = (e) => {
    const b = e.target.closest('[data-focus]');
    if (b) choose(b.dataset.focus);
  };
}

async function choose(focus) {
  if (!gh.token()) {
    toast('Сначала вставьте ключ доступа в «Настройках»', true);
    location.hash = '#/settings';
    return;
  }
  app.querySelectorAll('.choice').forEach((b) => { b.disabled = true; });
  try {
    const known = await workoutIds();
    await gh.runGenerator(focus);
    const pending = { focus, since: Date.now(), known };
    localStorage.setItem(PENDING, JSON.stringify(pending));
    renderWaiting(pending);
  } catch (e) {
    toast(e.message, true);
    app.querySelectorAll('.choice').forEach((b) => { b.disabled = false; });
  }
}

function renderWaiting(pending) {
  const seq = viewSeq;
  const f = FOCUS[pending.focus] || FOCUS.full;
  app.innerHTML = `<div class="card center waiting">
      <div class="spinner"></div>
      <h2>Составляю тренировку: ${f.name.toLowerCase()}</h2>
      <p class="muted" id="wait-text">Обычно это занимает 1–3 минуты. Можно закрыть приложение — тренировка сохранится.</p>
      <button class="btn ghost" id="cancel">Отменить ожидание</button>
    </div>`;
  document.getElementById('cancel').onclick = () => { localStorage.removeItem(PENDING); renderToday(); };
  const text = document.getElementById('wait-text');
  const tick = async () => {
    if (seq !== viewSeq) return; // ушли с этого экрана
    try {
      const ids = await workoutIds();
      const fresh = ids.find((id) => !pending.known.includes(id));
      if (fresh) {
        localStorage.removeItem(PENDING);
        location.hash = `#/w/${fresh}`;
        return;
      }
      const run = await gh.lastRun().catch(() => null);
      if (run && run.status === 'completed' && run.conclusion !== 'success' && Date.parse(run.created_at) >= pending.since - 60000) {
        localStorage.removeItem(PENDING);
        text.innerHTML = `Не получилось составить тренировку. <a href="${run.html_url}" target="_blank" rel="noopener">Подробности на GitHub</a>`;
        return;
      }
      if (Date.now() - pending.since > 6 * 60 * 1000) {
        text.innerHTML = `Что-то долго. GitHub иногда задерживает запуск — подождите ещё немного или посмотрите <a href="https://github.com/${esc(gh.repo())}/actions" target="_blank" rel="noopener">журнал запусков</a>.`;
      }
    } catch { /* временная ошибка сети — попробуем ещё раз */ }
    setTimeout(tick, 8000);
  };
  setTimeout(tick, 15000);
}

async function renderWorkout(id, isLatest = false) {
  loading();
  let file;
  try { file = await gh.getJson(`data/workouts/${id}.json`); } catch (e) { return errorView(e); }
  if (!file) { app.innerHTML = '<div class="card">Тренировка не найдена.</div>'; return; }
  const w = file.data;
  const saved = localStorage.getItem(draftKey(id));
  const log = saved ? JSON.parse(saved) : (w.log ? structuredClone(w.log) : emptyLog(w));
  // На случай, если в плане больше упражнений, чем в черновике.
  for (const ex of w.exercises) {
    if (!log.exercises.find((l) => l.exerciseId === ex.exerciseId)) log.exercises.push(emptyLog({ exercises: [ex] }).exercises[0]);
  }
  const persist = () => localStorage.setItem(draftKey(id), JSON.stringify(log));

  const list = (items, title, doneKey) => `
    <section class="card">
      <div class="row between"><h2>${title}</h2>
        <label class="check"><input type="checkbox" data-flag="${doneKey}" ${log[doneKey] ? 'checked' : ''}> сделано</label></div>
      ${items.map((it) => {
        const ex = byId[it.exerciseId] || { name: it.exerciseId, pat: 'squat', how: '', muscles: '' };
        return `<div class="mini">
          ${media(ex, true)}
          <div class="mini-text"><b>${esc(ex.name)}</b><div class="amount">${esc(it.amount)}</div>
          ${it.note ? `<div class="muted">${esc(it.note)}</div>` : ''}${howTo(ex)}</div></div>`;
      }).join('')}
    </section>`;

  const exerciseCards = w.exercises.map((plan, i) => {
    const ex = byId[plan.exerciseId] || { name: plan.exerciseId, pat: 'squat', how: '', muscles: '' };
    const lg = log.exercises.find((l) => l.exerciseId === plan.exerciseId);
    const weightTxt = plan.weightKg != null ? ` · <b>${plan.weightKg} кг</b>` : '';
    return `<section class="card ex" data-ex="${i}">
      <div class="ex-head"><span class="num">${i + 1}</span><h3>${esc(ex.name)}</h3></div>
      ${media(ex)}
      <div class="plan">${plan.sets} × ${esc(plan.reps)}${weightTxt} · отдых ${fmtRest(plan.restSec)}</div>
      ${plan.note ? `<div class="note">${esc(plan.note)}</div>` : ''}
      ${howTo(ex)}
      <div class="sets">
        <div class="set head"><span>Подход</span><span>Вес, кг</span><span>Повторы</span><span></span></div>
        ${lg.sets.map((s, j) => `<div class="set">
          <span>${j + 1}</span>
          <input inputmode="decimal" data-s="${i}.${j}.weightKg" value="${esc(s.weightKg)}" placeholder="—">
          <input inputmode="text" data-s="${i}.${j}.reps" value="${esc(s.reps)}" placeholder="${esc(plan.reps)}">
          <button class="tick${s.done ? ' on' : ''}" data-tick="${i}.${j}" aria-label="Подход сделан">✓</button>
        </div>`).join('')}
      </div>
      <div class="row between">
        <div class="chips" data-feel="${i}">${['легко', 'нормально', 'тяжело'].map((f) => `<button class="chip${lg.feel === f ? ' on' : ''}" data-f="${f}">${f}</button>`).join('')}</div>
        <button class="btn ghost" data-rest="${plan.restSec}">⏱ ${fmtRest(plan.restSec)}</button>
      </div>
    </section>`;
  }).join('');

  const rpeLabel = (n) => (n == null ? 'Выберите оценку' : n <= 3 ? 'легко' : n <= 6 ? 'нормально' : n <= 8 ? 'тяжело' : 'на пределе');

  app.innerHTML = `
    <header class="w-head">
      <div class="muted">${isLatest ? 'Текущая тренировка · ' : ''}${fmtDate(w.date)}</div>
      <h1>${esc(w.title)}</h1>
      ${w.focus ? `<div class="focus">${esc(w.focus)}</div>` : ''}
      ${w.coachNote ? `<p class="coach">${esc(w.coachNote)}</p>` : ''}
      ${w.log ? `<div class="badge ok">Отмечено ✓</div>` : ''}
      ${w.bodyFocus ? `<div class="badge">${FOCUS[w.bodyFocus]?.icon || ''} ${FOCUS[w.bodyFocus]?.name || ''}</div>` : ''}
      ${w.source === 'rules' ? '<div class="badge">Составлено без ИИ</div>' : ''}
    </header>
    ${list(w.warmup, 'Разминка', 'warmupDone')}
    <h2 class="section">Основная часть</h2>
    ${exerciseCards}
    ${list(w.cooldown, 'Заминка', 'cooldownDone')}
    <section class="card">
      <h2>Как прошло?</h2>
      <p class="muted">Насколько тяжело было в целом, от 1 до 10</p>
      <div class="rpe">${Array.from({ length: 10 }, (_, k) => `<button data-rpe="${k + 1}" class="${log.rpe === k + 1 ? 'on' : ''}">${k + 1}</button>`).join('')}</div>
      <div class="muted center" id="rpeLabel">${rpeLabel(log.rpe)}</div>
      <textarea id="comment" rows="3" placeholder="Комментарий: что болело, что понравилось, что не получилось">${esc(log.comment)}</textarea>
      <button class="btn big" id="save">${w.log ? 'Сохранить изменения' : 'Сохранить тренировку'}</button>
      ${w.log?.savedAt ? `<p class="muted center">Сохранено ${new Date(w.log.savedAt).toLocaleString('ru-RU')}</p>` : ''}
    </section>`;

  app.oninput = (e) => {
    const t = e.target;
    if (t.dataset.s) {
      const [i, j, key] = t.dataset.s.split('.');
      log.exercises[i].sets[j][key] = t.value.replace(',', '.');
      persist();
    }
    if (t.id === 'comment') { log.comment = t.value; persist(); }
  };
  app.onchange = (e) => {
    if (e.target.dataset.flag) { log[e.target.dataset.flag] = e.target.checked; persist(); }
  };
  app.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tick) {
      const [i, j] = b.dataset.tick.split('.').map(Number);
      const s = log.exercises[i].sets[j];
      s.done = !s.done;
      if (s.done) {
        const plan = w.exercises[i];
        const prev = log.exercises[i].sets[j - 1];
        if (s.weightKg === '' || s.weightKg == null) s.weightKg = prev?.weightKg ?? plan.weightKg ?? '';
        if (!s.reps) s.reps = prev?.reps || firstNum(plan.reps);
        const row = b.closest('.set');
        row.querySelector('[data-s$="weightKg"]').value = s.weightKg;
        row.querySelector('[data-s$="reps"]').value = s.reps;
        startRest(plan.restSec);
      }
      b.classList.toggle('on', s.done);
      persist();
    } else if (b.dataset.f) {
      const i = b.parentNode.dataset.feel;
      const lg = log.exercises[i];
      lg.feel = lg.feel === b.dataset.f ? null : b.dataset.f;
      b.parentNode.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.f === lg.feel));
      persist();
    } else if (b.dataset.rest) {
      startRest(Number(b.dataset.rest));
    } else if (b.dataset.rpe) {
      log.rpe = Number(b.dataset.rpe);
      app.querySelectorAll('[data-rpe]').forEach((x) => x.classList.toggle('on', Number(x.dataset.rpe) === log.rpe));
      document.getElementById('rpeLabel').textContent = rpeLabel(log.rpe);
      persist();
    } else if (b.id === 'save') {
      if (log.rpe == null) return toast('Оцените, насколько было тяжело (1–10)', true);
      b.disabled = true;
      b.textContent = 'Сохраняю…';
      try {
        const clean = {
          ...log,
          savedAt: new Date().toISOString(),
          exercises: log.exercises.map((l) => ({
            ...l,
            sets: l.sets.map((s) => ({ done: s.done, weightKg: s.weightKg === '' || s.weightKg == null ? null : Number(s.weightKg), reps: s.reps === '' ? null : (Number(s.reps) || s.reps) })),
          })),
        };
        await gh.updateJson(`data/workouts/${id}.json`, (cur) => ({ ...cur, log: clean }), `Отметка тренировки ${id}`);
        localStorage.removeItem(draftKey(id));
        toast('Сохранено! Следующая тренировка учтёт эти результаты.');
        renderWorkout(id, isLatest);
      } catch (err) {
        toast(err.message, true);
        b.disabled = false;
        b.textContent = 'Сохранить тренировку';
      }
    }
  };
}

// ---------- таймер отдыха ----------
let timer = null;
function startRest(sec) {
  clearInterval(timer);
  document.querySelector('.rest')?.remove();
  let left = sec;
  const box = document.createElement('div');
  box.className = 'rest';
  box.innerHTML = `<div class="rest-label">Отдых</div><div class="rest-time"></div>
    <div class="row"><button class="btn ghost" data-a="plus">+15 с</button><button class="btn" data-a="stop">Готов</button></div>`;
  document.body.append(box);
  const show = () => { box.querySelector('.rest-time').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`; };
  show();
  box.onclick = (e) => {
    const a = e.target.dataset.a;
    if (a === 'plus') { left += 15; show(); }
    if (a === 'stop') { clearInterval(timer); box.remove(); }
  };
  timer = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      clearInterval(timer);
      box.remove();
      navigator.vibrate?.([300, 150, 300]);
      beep();
      toast('Отдых закончился — следующий подход!');
      return;
    }
    show();
  }, 1000);
}

function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator();
    o.frequency.value = 880;
    o.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.35);
  } catch { /* звук недоступен */ }
}

// ---------- история ----------
async function renderHistory() {
  loading();
  try {
    const ids = await workoutIds();
    if (!ids.length) { app.innerHTML = '<div class="card">Пока нет ни одной тренировки.</div>'; return; }
    const files = (await Promise.all(ids.slice(0, 20).map((id) => gh.getJson(`data/workouts/${id}.json`)))).filter(Boolean).map((f) => f.data);
    // Лучший и последний рабочий вес по каждому упражнению.
    const stats = {};
    for (const w of [...files].reverse()) {
      for (const l of w.log?.exercises || []) {
        const ws = l.sets.filter((s) => s.done && s.weightKg != null).map((s) => Number(s.weightKg));
        if (!ws.length) continue;
        const max = Math.max(...ws);
        const st = (stats[l.exerciseId] ||= { first: max, best: max, last: max, date: w.date });
        st.best = Math.max(st.best, max);
        st.last = max;
        st.date = w.date;
      }
    }
    const statRows = Object.entries(stats).map(([id, s]) => `<tr><td>${esc(byId[id]?.name || id)}</td><td>${s.first}</td><td><b>${s.last}</b></td><td>${s.last > s.first ? `+${+(s.last - s.first).toFixed(1)}` : ''}</td></tr>`).join('');
    app.innerHTML = `
      <h1>История</h1>
      ${files.map((w) => `<a class="card link" href="#/w/${w.id}">
        <div class="row between"><b>${fmtDate(w.date)}</b>${w.log ? `<span class="badge ok">✓ ${w.log.rpe}/10</span>` : '<span class="badge">не отмечена</span>'}</div>
        <div>${esc(w.title)}</div></a>`).join('')}
      ${statRows ? `<section class="card"><h2>Рабочие веса</h2><table class="stats"><tr><th>Упражнение</th><th>Было</th><th>Сейчас</th><th></th></tr>${statRows}</table></section>` : ''}`;
  } catch (e) { errorView(e); }
}

// ---------- анкета ----------
const OPTIONS = {
  sex: [['male', 'мужской'], ['female', 'женский']],
  goal: [['muscle', 'Набор мышечной массы'], ['strength', 'Сила'], ['tone', 'Тонус и здоровье'], ['fatloss', 'Снижение веса'], ['endurance', 'Выносливость']],
  alsoImportant: [['health', 'здоровье'], ['coordination', 'координация'], ['posture', 'осанка'], ['endurance', 'выносливость'], ['flexibility', 'гибкость']],
  level: [['beginner', 'Новичок (до 6 месяцев)'], ['intermediate', 'Средний (6 мес – 2 года)'], ['advanced', 'Продвинутый (больше 2 лет)']],
  durationMin: [[45, '45 минут'], [60, '60 минут'], [75, '75 минут'], [90, '90 минут']],
  equipment: [['barbell', 'штанга'], ['dumbbell', 'гантели'], ['machine', 'тренажёры'], ['cable', 'блоки, кроссовер'], ['kettlebell', 'гири'], ['pullupbar', 'турник'], ['bands', 'резинки'], ['box', 'тумба, степ'], ['medball', 'медбол'], ['jumprope', 'скакалка'], ['cardio', 'кардиотренажёры']],
  injuries: [['knees', 'колени'], ['lowback', 'поясница'], ['shoulders', 'плечи'], ['wrists', 'запястья'], ['elbows', 'локти'], ['neck', 'шея'], ['hips', 'тазобедренные']],
};

async function renderProfile() {
  loading();
  let p;
  try { p = (await gh.getJson('data/profile.json'))?.data || {}; } catch (e) { return errorView(e); }
  const select = (name) => `<select name="${name}">${OPTIONS[name].map(([v, t]) => `<option value="${v}" ${String(p[name]) === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  const checks = (name) => `<div class="checks">${OPTIONS[name].map(([v, t]) => `<label class="check"><input type="checkbox" name="${name}" value="${v}" ${(p[name] || []).includes(v) ? 'checked' : ''}> ${t}</label>`).join('')}</div>`;
  app.innerHTML = `
    <h1>Анкета</h1>
    <form class="card form" id="pf">
      <div class="grid3">
        <label>Пол ${select('sex')}</label>
        <label>Возраст <input name="age" inputmode="numeric" value="${esc(p.age)}"></label>
        <label>Вес, кг <input name="bodyWeightKg" inputmode="decimal" value="${esc(p.bodyWeightKg)}"></label>
      </div>
      <label>Телосложение <input name="build" value="${esc(p.build)}" placeholder="например: худощавое"></label>
      <label>Главная цель ${select('goal')}</label>
      <fieldset><legend>Также важно</legend>${checks('alsoImportant')}</fieldset>
      <label>Уровень ${select('level')}</label>
      <label>Длительность тренировки ${select('durationMin')}</label>
      <fieldset><legend>Оборудование в зале</legend>${checks('equipment')}</fieldset>
      <fieldset><legend>Где болит или были травмы</legend>${checks('injuries')}</fieldset>
      <label>Травмы и ограничения подробнее
        <textarea name="limitations" rows="3" placeholder="например: после растяжения голеностопа в 2025 году, не люблю бег">${esc(p.limitations)}</textarea></label>
      <label>Известные рабочие веса (необязательно)
        <textarea name="currentWeights" rows="2" placeholder="например: жим гантелей 10 кг, тяга блока 30 кг">${esc(p.currentWeights)}</textarea></label>
      <label class="wish">Пожелания на эту неделю
        <textarea name="weekWishes" rows="3" placeholder="например: болит плечо после футбола; хочу больше на руки; в четверг мало времени">${esc(p.weekWishes)}</textarea>
        ${p.weekWishesUpdatedAt ? `<span class="muted">Обновлено ${new Date(p.weekWishesUpdatedAt).toLocaleDateString('ru-RU')}</span>` : ''}</label>
      <button class="btn big" type="submit">Сохранить анкету</button>
    </form>`;

  document.getElementById('pf').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const num = (v) => (v === '' || v == null ? null : Number(String(v).replace(',', '.')));
    const next = {
      sex: fd.get('sex'),
      age: num(fd.get('age')),
      bodyWeightKg: num(fd.get('bodyWeightKg')),
      build: fd.get('build').trim(),
      goal: fd.get('goal'),
      alsoImportant: fd.getAll('alsoImportant'),
      level: fd.get('level'),
      durationMin: Number(fd.get('durationMin')),
      equipment: fd.getAll('equipment'),
      injuries: fd.getAll('injuries'),
      limitations: fd.get('limitations').trim(),
      currentWeights: fd.get('currentWeights').trim(),
      weekWishes: fd.get('weekWishes').trim(),
    };
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'Сохраняю…';
    try {
      const now = new Date().toISOString();
      await gh.updateJson('data/profile.json', (cur) => ({
        ...(cur || {}),
        ...next,
        weekWishesUpdatedAt: (cur?.weekWishes || '') !== next.weekWishes ? now : cur?.weekWishesUpdatedAt ?? null,
        updatedAt: now,
      }), 'Анкета обновлена');
      toast('Анкета сохранена');
    } catch (err) { toast(err.message, true); }
    btn.disabled = false;
    btn.textContent = 'Сохранить анкету';
  };
}

// ---------- настройки ----------
function renderSettings() {
  const has = !!gh.token();
  app.innerHTML = `
    <h1>Настройки</h1>
    <section class="card form">
      <h2>Ключ доступа GitHub</h2>
      <p class="muted">Нужен, чтобы сохранять отметки и анкету. Хранится только в этом браузере. Как его получить — в инструкции (файл README в репозитории).</p>
      <label>Ключ <input id="tok" type="password" autocomplete="off" placeholder="${has ? 'сохранён — вставьте новый, чтобы заменить' : 'github_pat_…'}"></label>
      <div class="row"><button class="btn" id="saveTok">Сохранить</button><button class="btn ghost" id="check">Проверить</button>${has ? '<button class="btn ghost" id="delTok">Удалить</button>' : ''}</div>
      <p id="status" class="muted">Репозиторий: ${esc(gh.repo())}</p>
    </section>
    <section class="card">
      <h2>Составление тренировок</h2>
      <p class="muted">Новая тренировка составляется, когда на вкладке «Тренировка» выбрана часть тела.</p>
      <p id="run" class="muted"></p>
      <p><a href="https://github.com/${esc(gh.repo())}/actions" target="_blank" rel="noopener">Журнал запусков на GitHub</a></p>
    </section>
    <section class="card muted small">
      Фото упражнений — из открытой базы <a href="https://github.com/yuhonas/free-exercise-db" target="_blank" rel="noopener">free-exercise-db</a> (общественное достояние). Схемы нарисованы для этого приложения.
    </section>`;
  const status = document.getElementById('status');
  document.getElementById('saveTok').onclick = () => {
    const v = document.getElementById('tok').value.trim();
    if (!v) return toast('Вставьте ключ в поле', true);
    gh.setToken(v);
    toast('Ключ сохранён');
    renderSettings();
  };
  document.getElementById('delTok')?.addEventListener('click', () => { gh.setToken(''); renderSettings(); });
  document.getElementById('check').onclick = async () => {
    status.textContent = 'Проверяю…';
    try {
      const r = await gh.checkAccess();
      status.textContent = r.canPush ? `✓ Всё в порядке: доступ к ${r.name} на запись есть.` : `Репозиторий ${r.name} виден, но записи нет — проверьте права ключа (Contents: Read and write).`;
    } catch (e) { status.textContent = e.message; }
  };
  gh.lastRun().then((r) => {
    if (!r) return;
    const st = r.status !== 'completed' ? 'идёт сейчас' : r.conclusion === 'success' ? 'успешно' : 'с ошибкой';
    document.getElementById('run').textContent = `Последний запуск: ${new Date(r.created_at).toLocaleString('ru-RU')} — ${st}.`;
  }).catch(() => {});
}

// ---------- навигация ----------
async function route() {
  const h = location.hash || '#/';
  const tab = h.startsWith('#/w/') ? (h.slice(4).startsWith(todayStr()) ? '#/' : '#/history') : h;
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === tab));
  app.onclick = app.oninput = app.onchange = null;
  viewSeq++;
  window.scrollTo(0, 0);
  if (h.startsWith('#/w/')) return renderWorkout(decodeURIComponent(h.slice(4)));
  if (h === '#/history') return renderHistory();
  if (h === '#/profile') return renderProfile();
  if (h === '#/settings') return renderSettings();
  return renderToday();
}

async function start() {
  catalog = await (await fetch('exercises.json', { cache: 'no-cache' })).json();
  byId = Object.fromEntries(catalog.map((x) => [x.id, x]));
  window.addEventListener('hashchange', route);
  // При каждом открытии приложение начинает с вопроса «что тренируем».
  if (location.hash.startsWith('#/w/')) history.replaceState(null, '', '#/');
  if (!gh.token() && !location.hash) location.hash = '#/settings';
  route();
}

start().catch(errorView);
