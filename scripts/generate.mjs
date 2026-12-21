// Создаёт новую тренировку в data/workouts/<дата>.json.
// Запускается из приложения через GitHub Actions после выбора: верх тела, низ тела или всё тело
// (переменная окружения FOCUS = upper | lower | full).

import fs from 'node:fs/promises';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { allowedExercises, rulesWorkout } from './rules.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DATA = path.join(ROOT, 'data');
const WORKOUTS = path.join(DATA, 'workouts');
const FOCUS = ['upper', 'lower', 'full'].includes(process.env.FOCUS) ? process.env.FOCUS : 'full';
export const FOCUS_TEXT = {
  upper: 'ВЕРХ ТЕЛА: грудь, спина, плечи, руки (можно 1 упражнение на пресс/кор)',
  lower: 'НИЗ ТЕЛА: квадрицепсы, задняя поверхность бедра, ягодицы, икры (можно 1 упражнение на пресс/кор)',
  full: 'ВСЁ ТЕЛО: ноги, толкающее и тянущее движение для верха, кор',
};
const FOCUS_SHORT = { upper: 'верх тела', lower: 'низ тела', full: 'всё тело' };
const MODEL = 'claude-opus-5-5';
const HISTORY_FOR_AI = 8;

const readJson = async (p, fallback) => {
  try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return fallback; }
};

function kyivNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', hourCycle: 'h23', weekday: 'short',
    }).formatToParts(new Date()).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), weekday: parts.weekday };
}

async function loadHistory() {
  await fs.mkdir(WORKOUTS, { recursive: true });
  const files = (await fs.readdir(WORKOUTS)).filter((f) => f.endsWith('.json')).sort();
  const list = [];
  for (const f of files) list.push(await readJson(path.join(WORKOUTS, f), null));
  const key = (id) => { const [y, m, d, n] = id.split('-'); return `${y}-${m}-${d}-${String(n || 1).padStart(4, '0')}`; };
  return list.filter(Boolean).sort((a, b) => (key(a.id) < key(b.id) ? -1 : 1));
}

const GOALS = { strength: 'сила', muscle: 'мышечная масса', fatloss: 'снижение веса (жира)', tone: 'тонус и здоровье', endurance: 'выносливость' };
const LEVELS = { beginner: 'новичок', intermediate: 'средний', advanced: 'продвинутый' };
const INJ = { knees: 'колени', lowback: 'поясница', shoulders: 'плечи', wrists: 'запястья', elbows: 'локти', neck: 'шея', hips: 'тазобедренные суставы' };
const EQ = { barbell: 'штанга', dumbbell: 'гантели', machine: 'тренажёры', cable: 'блоки/кроссовер', kettlebell: 'гири', bands: 'резинки', pullupbar: 'турник', cardio: 'кардиотренажёры', box: 'тумба/степ', medball: 'медбол', jumprope: 'скакалка' };
const ALSO = { health: 'здоровье', coordination: 'координация', posture: 'осанка', endurance: 'выносливость', flexibility: 'гибкость' };
const SEX = { male: 'мужской', female: 'женский' };

function profileText(p, today) {
  const wishesAge = p.weekWishesUpdatedAt
    ? Math.round((Date.parse(today) - Date.parse(p.weekWishesUpdatedAt.slice(0, 10))) / 86400000)
    : null;
  return [
    `Пол: ${SEX[p.sex] || '—'}; возраст: ${p.age || '—'}; вес тела: ${p.bodyWeightKg ? `${p.bodyWeightKg} кг` : '—'}; телосложение: ${p.build || '—'}`,
    `Главная цель: ${GOALS[p.goal] || p.goal || 'не указана'}`,
    `Также важно: ${(p.alsoImportant || []).map((a) => ALSO[a] || a).join(', ') || '—'}`,
    `Уровень: ${LEVELS[p.level] || p.level || 'не указан'}`,
    `Длительность тренировки: ${p.durationMin || 60} мин (включая разминку и заминку)`,
    `Оборудование: ${(p.equipment || []).map((e) => EQ[e] || e).join(', ') || 'только вес тела'}`,
    `Больные места: ${(p.injuries || []).map((i) => INJ[i] || i).join(', ') || 'нет'}`,
    `Травмы и ограничения (со слов): ${p.limitations || '—'}`,
    `Известные рабочие веса (со слов): ${p.currentWeights || '—'}`,
    `Пожелания на эту неделю: ${p.weekWishes || '—'}${wishesAge != null && p.weekWishes ? ` (написаны ${wishesAge} дн. назад${wishesAge > 7 ? ', вероятно устарели' : ''})` : ''}`,
  ].join('\n');
}

function historyText(history, byId) {
  if (!history.length) return 'Прошлых тренировок нет — это первая.';
  return history.map((w) => {
    const head = `### ${w.date}${w.bodyFocus ? ` [${FOCUS_SHORT[w.bodyFocus]}]` : ''} — ${w.title}${w.log ? `; общая тяжесть ${w.log.rpe ?? '?'}/10` : '; НЕ ОТМЕЧЕНА (возможно, пропущена)'}`;
    const comment = w.log?.comment ? `Комментарий: ${w.log.comment}` : '';
    const lines = (w.exercises || []).map((ex) => {
      const name = byId[ex.exerciseId]?.name || ex.exerciseId;
      const plan = `план ${ex.sets}×${ex.reps}${ex.weightKg != null ? ` @ ${ex.weightKg} кг` : ''}`;
      const lg = w.log?.exercises?.find((l) => l.exerciseId === ex.exerciseId);
      if (!lg) return `- ${ex.exerciseId} (${name}): ${plan}`;
      const sets = (lg.sets || []).map((s) => (s.done ? `${s.weightKg ?? '-'}кг×${s.reps ?? '?'}` : 'не сделан')).join(', ');
      return `- ${ex.exerciseId} (${name}): ${plan}; факт: ${sets}${lg.feel ? `; ощущение: ${lg.feel}` : ''}`;
    });
    return [head, comment, ...lines].filter(Boolean).join('\n');
  }).join('\n\n');
}

function catalogText(list) {
  return list.map((x) => `${x.id} | ${x.name} | ${x.muscles} | шаг веса: ${x.step || '—'} кг`).join('\n');
}

const SYSTEM = `Ты — опытный и бережный тренер в тренажёрном зале. Ты составляешь одну тренировку на сегодня для подопечного, данные которого (пол, возраст, вес) указаны в анкете. Часто это подросток: тогда соблюдай правила для юных спортсменов.
Перед тренировкой подопечный сам выбирает, что тренировать: верх тела, низ тела или всё тело. Строго следуй этому выбору. Смотри на даты прошлых тренировок: если те же мышцы нагружались меньше 48 часов назад, сделай тренировку легче (меньше подходов, без повышения веса) и коротко предупреди об этом в coachNote. Не повторяй один в один прошлую тренировку на ту же часть тела: меняй 1–2 упражнения, оставляя основные для прогрессии весов.

Безопасность (особенно для подростков до 18 лет):
- Главное — техника. Никаких максимальных весов, повторений «на 1 раз» и подходов до полного отказа: оставляй 2–3 повтора в запасе (тяжесть подхода около 7 из 10).
- Основной диапазон 8–12 повторов (для базовых упражнений 6–10), отдых 60–120 с.
- Сложные упражнения со штангой (присед, становая, жим) — только если уровень не «новичок» или если в истории уже уверенно сделаны лёгкие варианты; новичку начинай с гантелей, тренажёров, веса тела и лёгкой штанги.
- Учитывай травмы и ограничения из анкеты в первую очередь: при сомнении выбирай более щадящий вариант.

Цели «набор мышечной массы», «здоровье», «координация» (смотри анкету):
- В основной части СТРОГО 5–6 упражнений, в каждом 3–4 подхода (sets = 3 или 4). Сначала многосуставные (базовые) упражнения, потом изолирующие. Постепенная прогрессия.
- Одно из 5–6 упражнений — на координацию, баланс или взрывную силу, подходящее к выбранной части тела (для ног и всего тела: выпады ходьбой, зашагивания, упражнения на одной ноге, прыжки малой амплитуды; для верха: броски медбола, турецкий подъём, скалолаз, паллоф-пресс). Ставь его первым, пока нет усталости, 3 подхода по 5–8 повторов.
- Для худощавого подростка, который хочет набрать массу, кардио оставляй только в разминке.
- В coachNote можно коротко напомнить о сне, еде с достаточным количеством белка и регулярности — без медицинских советов.

Прогрессия по отметкам:
- Если все подходы сделаны и было легко или нормально (общая тяжесть ≤ 7), добавь вес на шаг (штанга +2,5 кг, гантели +1–2 кг, тренажёры +2,5–5 кг) или 1–2 повтора. Если было тяжело, подходы не доделаны или тяжесть 8–10, оставь вес или снизь на 5–10%. Если тренировка не отмечена, не повышай нагрузку.
- Если рабочий вес неизвестен, поставь weightKg = null и в note подскажи, как подобрать вес (лёгкий, чтобы последние 2–3 повтора давались с усилием, но технично). Для упражнений с весом тела и кардио weightKg = null.

Оформление:
- Используй ТОЛЬКО упражнения из каталога, по их id. Каталог уже отфильтрован по оборудованию и больным местам.
- Учитывай пожелания на эту неделю, если они свежие.
- Уложись по времени в указанную длительность: разминка 7–10 мин, заминка 5–8 мин, остальное — основная часть с учётом отдыха.
- Разминка: 3–5 пунктов (лёгкое кардио + суставная разминка/активация). Заминка: 3–5 растяжек. amount — сколько делать, например «5 мин», «10 раз», «30 с на сторону».
- reps — строка, например «8–10», «12», «30–40 с», «6 на каждую ногу». restSec — отдых между подходами в секундах.
- Все тексты по-русски, коротко и по делу, обращение на «ты». note — 1 короткая подсказка к упражнению (можно пустую). coachNote — 1–3 предложения: что сегодня главное и что изменилось по сравнению с прошлым разом.`;

function buildSchema(pool) {
  const ids = (kind) => {
    const list = pool.filter((x) => x.kind.includes(kind)).map((x) => x.id);
    return z.enum(list.length ? list : pool.map((x) => x.id));
  };
  const item = (kind) => z.object({ exerciseId: ids(kind), amount: z.string(), note: z.string() });
  return z.object({
    title: z.string(),
    focus: z.string(),
    coachNote: z.string(),
    warmup: z.array(item('warmup')),
    exercises: z.array(z.object({
      exerciseId: ids('main'),
      sets: z.number().int(),
      reps: z.string(),
      weightKg: z.number().nullable(),
      restSec: z.number().int(),
      note: z.string(),
    })),
    cooldown: z.array(item('cooldown')),
  });
}

async function aiWorkout({ profile, catalog, history, date }) {
  const pool = allowedExercises(catalog, profile);
  const byId = Object.fromEntries(catalog.map((x) => [x.id, x]));
  const client = new Anthropic();
  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: betaZodOutputFormat(buildSchema(pool)) },
    system: SYSTEM,
    messages: [{
      role: 'user',
      content: [
        `Сегодня: ${date}.`,
        `## Выбор на сегодня\n${FOCUS_TEXT[FOCUS]}`,
        '## Анкета', profileText(profile, date),
        `## Прошлые тренировки (последние ${HISTORY_FOR_AI}, от старых к новым)`, historyText(history.slice(-HISTORY_FOR_AI), byId),
        '## Каталог упражнений (id | название | мышцы | шаг веса)', catalogText(pool),
        `Составь тренировку на сегодня: ${FOCUS_SHORT[FOCUS]}.`,
      ].join('\n\n'),
    }],
  });
  if (response.stop_reason === 'refusal') throw new Error('Модель отказалась отвечать');
  if (response.stop_reason === 'max_tokens') throw new Error('Ответ обрезан по длине');
  const out = response.parsed_output;
  if (!out || !out.exercises?.length) throw new Error('Пустой ответ модели');
  return { ...out, model: response.model };
}

function clean(workout, catalog) {
  const ids = new Set(catalog.map((x) => x.id));
  const keep = (arr) => (arr || []).filter((x) => ids.has(x.exerciseId));
  return {
    ...workout,
    warmup: keep(workout.warmup),
    // 5–6 упражнений по 3–4 подхода — так задано в требованиях.
    exercises: keep(workout.exercises).slice(0, 6).map((x) => ({
      ...x,
      sets: Math.min(Math.max(Number(x.sets) || 3, 3), 4),
      restSec: Math.min(Math.max(Number(x.restSec) || 90, 15), 300),
      weightKg: x.weightKg == null || Number.isNaN(Number(x.weightKg)) ? null : Number(x.weightKg),
    })),
    cooldown: keep(workout.cooldown),
  };
}

async function main() {
  const today = kyivNow().date;
  const history = await loadHistory();
  let id = today;
  for (let n = 2; history.some((w) => w.id === id); n++) id = `${today}-${n}`;

  const profile = await readJson(path.join(DATA, 'profile.json'), {});
  const catalog = await readJson(path.join(ROOT, 'exercises.json'), []);
  const args = { profile, catalog, history, date: today, focus: FOCUS };

  let workout;
  let source = 'ai';
  if (process.env.ANTHROPIC_API_KEY) {
    try {
      workout = await aiWorkout(args);
    } catch (err) {
      const kind = err instanceof Anthropic.AuthenticationError ? 'неверный ключ API'
        : err instanceof Anthropic.RateLimitError ? 'превышен лимит запросов'
        : err instanceof Anthropic.APIConnectionError ? 'нет связи с API'
        : err instanceof Anthropic.APIError ? `ошибка API ${err.status ?? ''}`
        : 'ошибка';
      console.warn(`::warning::ИИ не смог составить тренировку (${kind}): ${err.message}. Использую встроенные правила.`);
    }
  } else {
    console.warn('::warning::Секрет ANTHROPIC_API_KEY не задан — тренировка составлена по встроенным правилам.');
  }
  if (!workout) { workout = rulesWorkout(args); source = 'rules'; }

  const result = {
    id,
    date: today,
    createdAt: new Date().toISOString(),
    bodyFocus: FOCUS,
    source,
    ...clean(workout, catalog),
    log: null,
  };
  await fs.writeFile(path.join(WORKOUTS, `${id}.json`), JSON.stringify(result, null, 2) + '\n');
  console.log(`Готово: ${id} — ${result.title} (${source === 'ai' ? 'ИИ' : 'правила'}), упражнений: ${result.exercises.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
