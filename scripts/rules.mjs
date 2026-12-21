// Запасной генератор без ИИ: срабатывает, если нет ключа API или запрос не удался.
// Чередует две тренировки всего тела (A и B) и наращивает веса по отметкам.

const INJURY_STRESS = {
  knees: 'knee', lowback: 'lowback', shoulders: 'shoulder', wrists: 'wrist',
  elbows: 'elbow', neck: 'neck', hips: 'hip',
};

export function allowedExercises(catalog, profile) {
  const eq = new Set(profile.equipment || []);
  const banned = new Set((profile.injuries || []).map((i) => INJURY_STRESS[i]).filter(Boolean));
  return catalog.filter(
    (x) => (x.eq.length === 0 || x.eq.some((e) => eq.has(e))) && !x.stress.some((s) => banned.has(s)),
  );
}

// Последний записанный рабочий вес и ощущения по каждому упражнению.
export function lastResults(history) {
  const res = {};
  for (const w of history) { // history отсортирована от старых к новым
    if (!w.log) continue;
    for (const ex of w.log.exercises || []) {
      const done = (ex.sets || []).filter((s) => s.done && s.weightKg != null && s.weightKg !== '');
      if (!done.length) continue;
      const allDone = (ex.sets || []).every((s) => s.done);
      res[ex.exerciseId] = {
        weightKg: Math.max(...done.map((s) => Number(s.weightKg))),
        feel: ex.feel || null,
        allDone,
        rpe: w.log.rpe ?? null,
        date: w.date,
      };
    }
  }
  return res;
}

const ORDER = {
  upper: [['bench', 'chestpress', 'pushup'], ['vpull', 'invrow'], ['vpush'], ['hrow', 'row1', 'bentrow'], ['raise', 'facepull', 'rearfly', 'fly'], ['curl'], ['triceps']],
  lower: [['squat', 'legpress'], ['hinge'], ['lunge'], ['bridge'], ['legcurl', 'legext', 'abduct', 'kickback'], ['calf'], ['plank', 'deadbug']],
  A: [['squat', 'legpress'], ['bench', 'chestpress', 'pushup'], ['hrow', 'row1'], ['bridge', 'hinge'], ['raise', 'facepull', 'pullapart'], ['plank', 'deadbug']],
  B: [['hinge', 'swing'], ['vpull'], ['lunge'], ['vpush'], ['legcurl', 'abduct', 'kickback'], ['pallof', 'sideplank', 'hugknees']],
};

const SCHEME = {
  strength: { sets: 4, reps: '5–6', rest: 150 },
  muscle: { sets: 3, reps: '8–12', rest: 90 },
  fatloss: { sets: 3, reps: '10–15', rest: 60 },
  tone: { sets: 3, reps: '10–12', rest: 75 },
  endurance: { sets: 2, reps: '15–20', rest: 45 },
};

function round(w, step) {
  if (!step) return w;
  return Math.round(w / step) * step;
}

const COORD = {
  upper: ['medball_chest_pass', 'turkish_getup', 'mountain_climbers', 'pallof_press'],
  lower: ['step_up_knee', 'walking_lunge', 'lateral_bound', 'single_leg_deadlift'],
  A: ['step_up_knee', 'lateral_bound', 'medball_chest_pass', 'mountain_climbers'],
  B: ['walking_lunge', 'single_leg_deadlift', 'medball_slam', 'mountain_climbers'],
};

const TITLES = {
  upper: ['Верх тела', 'Грудь, спина, плечи, руки'],
  lower: ['Низ тела', 'Ноги, ягодицы, кор'],
  A: ['Всё тело: присед и жим', 'Ноги (квадрицепсы), грудь, спина'],
  B: ['Всё тело: тяга и выпады', 'Задняя поверхность бедра, ягодицы, спина, плечи'],
};

export function rulesWorkout({ profile, catalog, history, date, focus = 'full' }) {
  const pool = allowedExercises(catalog, profile);
  const last = lastResults(history);
  const prev = [...history].reverse().find((w) => w.variant);
  const variant = focus === 'upper' || focus === 'lower' ? focus : prev?.variant === 'A' ? 'B' : 'A';
  const scheme = SCHEME[profile.goal] || SCHEME.tone;
  const beginner = profile.level === 'beginner';
  const minutes = Number(profile.durationMin) || 60;
  const total = minutes <= 50 ? 5 : 6; // 5–6 упражнений в основной части
  const used = new Set();

  const exercises = [];
  if ((profile.alsoImportant || []).includes('coordination')) {
    const coord = COORD[variant].map((id) => pool.find((x) => x.id === id)).find(Boolean);
    if (coord) {
      used.add(coord.id);
      exercises.push({ exerciseId: coord.id, sets: 3, reps: '6–8 на сторону', weightKg: null, restSec: 60, note: 'Медленно и точно: координация важнее скорости' });
    }
  }
  let strengthCount = 0;
  for (const pats of ORDER[variant]) {
    if (exercises.length >= total) break;
    const options = pool
      .filter((x) => x.kind.includes('main') && pats.includes(x.pat) && !used.has(x.id))
      // Новичку сначала гантели, тренажёры и вес тела, штанга — позже.
      .sort((x, y) => (beginner ? Number(x.eq.includes('barbell')) - Number(y.eq.includes('barbell')) : 0));
    // Предпочитаем упражнение, которое уже делали (для прогрессии), затем первое подходящее.
    const pick = options.find((x) => last[x.id]) || options[0];
    if (!pick) continue;
    used.add(pick.id);
    const r = last[pick.id];
    let weightKg = null;
    let note = '';
    if (r && pick.step) {
      const easy = r.allDone && r.feel !== 'тяжело' && (r.rpe == null || r.rpe <= 7);
      const hard = !r.allDone || r.feel === 'тяжело' || (r.rpe != null && r.rpe >= 9);
      if (easy) { weightKg = round(r.weightKg + pick.step, pick.step); note = `+${pick.step} кг к прошлому разу`; }
      else if (hard) { weightKg = round(r.weightKg * 0.95, pick.step); note = 'Чуть легче, чем в прошлый раз — отработайте технику'; }
      else { weightKg = r.weightKg; note = 'Тот же вес, постарайтесь сделать чище'; }
    } else if (pick.step) {
      note = 'Подберите вес, с которым последние 2 повтора даются с трудом, но с чистой техникой';
    }
    const isHold = ['plank', 'sideplank'].includes(pick.pat);
    exercises.push({
      exerciseId: pick.id,
      // 3–4 подхода: базовые (первые) упражнения по 4, остальные по 3.
      sets: strengthCount++ < 2 ? 4 : 3,
      reps: isHold ? '30–40 с' : scheme.reps,
      weightKg,
      restSec: scheme.rest,
      note,
    });
  }

  const pickKind = (kind, n, prefer = []) => {
    const list = pool.filter((x) => x.kind.includes(kind));
    const sorted = [...list.filter((x) => prefer.includes(x.id)), ...list.filter((x) => !prefer.includes(x.id))];
    return sorted.slice(0, n);
  };
  const cardio = pool.find((x) => x.pat === 'bike' || x.pat === 'walk');
  const warmup = [
    ...(cardio ? [{ exerciseId: cardio.id, amount: '5 мин', note: 'Спокойный темп' }] : []),
    ...pickKind('warmup', 4, ['cat_cow', 'hip_circles', 'arm_circles', 'glute_bridge', 'bodyweight_squat', 'band_pull_apart'])
      .filter((x) => x.id !== cardio?.id)
      .slice(0, 3)
      .map((x) => ({ exerciseId: x.id, amount: '10 раз', note: '' })),
  ];
  const cooldown = pickKind('cooldown', 4, ['hamstring_stretch', 'hip_flexor_stretch', 'glute_stretch', 'chest_stretch', 'childs_pose'])
    .filter((x) => x.pat !== 'bike' && x.pat !== 'walk')
    .slice(0, 4)
    .map((x) => ({ exerciseId: x.id, amount: '30–40 с', note: '' }));

  return {
    variant,
    title: TITLES[variant][0],
    focus: TITLES[variant][1],
    coachNote: 'Главное сегодня — чистая техника. Последние 2–3 повтора в подходе должны даваться с усилием, но без отказа.',
    warmup,
    exercises,
    cooldown,
  };
}
