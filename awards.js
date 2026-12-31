
// Титулы. Номинацию получает тот, у кого показатель действительно лучший.
// Кому номинации не досталось, получает шуточный титул: без титула не уходит никто.

// Тот же порядок, что и у цветных полей в common.js
const ORNAMENTS = ['мандарин', 'ёлку', 'шар', 'звезду'];

const CONSOLATION = [
  ['Душа компании', 'без тебя было бы тихо'],
  ['Хранитель оливье', 'салат под надёжной защитой'],
  ['Повелитель мандаринов', 'корочки не прячь'],
  ['Голос тоста', 'коротко, но с чувством'],
  ['Магистр бенгальских огней', 'искрит по делу'],
  ['Министр хорошего настроения', 'портфель на весь 2027-й'],
  ['Капитан шампанского', 'пробка летит куда надо'],
  ['Гроза холодильника', 'ночной дозор утверждён'],
  ['Лицо праздника', 'на всех фото'],
  ['Смотрящий за ёлкой', 'ни одна игрушка не упала'],
  ['Легенда танцпола', 'ещё не вечер'],
  ['Мастер загадочной улыбки', 'ответ был где-то рядом'],
  ['Черемша вечера', 'тихо, спокойно, не спеша'],
];

const sec = ms => (ms / 1000).toFixed(1).replace('.', ',') + ' с';
const avg = a => a.reduce((s, x) => s + x, 0) / a.length;
function plural(n, one, few, many) {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return `${n} ${one}`;
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}

// rounds: [{kind, correct, seconds, options}], players: [{id, score, joinedAt, answers, bestStreak, ranks, votes}]
function computeAwards(players, rounds, limit = 9) {
  const choiceIdx = rounds.map((r, i) => (r.kind === 'choice' && !r.practice ? i : -1)).filter(i => i >= 0);
  const stats = new Map();
  for (const p of players) {
    const seen = choiceIdx.filter(i => i >= p.joinedAt);
    const given = seen.filter(i => p.answers[i]);
    const right = given.filter(i => p.answers[i].correct);
    const wrong = given.filter(i => !p.answers[i].correct);
    const ms = list => list.map(i => p.answers[i].ms);
    const others = i => players.filter(o => o !== p && o.answers[i]);
    const shapes = [0, 0, 0, 0];
    given.forEach(i => shapes[p.answers[i].choice]++);
    const mid = p.ranks[Math.floor(rounds.length / 2) - 1];
    stats.set(p, {
      seen: seen.length, given: given.length, right: right.length, wrong: wrong.length,
      fast: right.length >= 2 ? avg(ms(right)) : null,
      hasty: wrong.length >= 2 ? avg(ms(wrong)) : null,
      clutch: right.length ? Math.min(...right.map(i => rounds[i].seconds * 1000 - p.answers[i].ms)) : null,
      lone: right.filter(i => others(i).length && !others(i).some(o => o.answers[i].correct)).length,
      crow: given.filter(i => others(i).length >= 3 && !others(i).some(o => o.answers[i].choice === p.answers[i].choice)).length,
      silent: seen.length - given.length,
      shape: shapes.indexOf(Math.max(...shapes)), shapeN: Math.max(...shapes),
      climb: mid ? mid - p.ranks[p.ranks.length - 1] : 0,
    });
  }
  const S = p => stats.get(p);

  // Лучший знаток раунда: титул задан в questions.json у самого раунда
  const byRound = [...new Set(choiceIdx.map(i => rounds[i].award).filter(Boolean))].map(title => {
    const idx = choiceIdx.filter(i => rounds[i].award === title);
    const hits = p => idx.filter(i => p.answers[i] && p.answers[i].correct).length;
    return { title, score: p => (hits(p) >= idx.length / 2 ? hits(p) : null), line: p => `${hits(p)} из ${idx.length} в раунде «${rounds[idx[0]].roundName}»` };
  });
  const slowEnough = players.filter(p => S(p).fast !== null).length >= 3;

  // score: чем больше, тем лучше; null — не претендует
  const nominations = [
    { title: 'Быстрострел',
      score: p => (S(p).fast === null ? null : -S(p).fast), line: p => `в среднем ${sec(S(p).fast)} на верный ответ` },
    { title: 'Снайпер',
      score: p => S(p).right || null, line: p => `${S(p).right} из ${choiceIdx.length} точно в цель` },
    { title: 'Народный избранник',
      score: p => (p.votes >= 2 ? p.votes : null), line: p => plural(p.votes, 'голос', 'голоса', 'голосов') + ' за вечер' },
    ...byRound,
    { title: 'Под бой курантов',
      score: p => (S(p).clutch !== null && S(p).clutch < 8000 ? -S(p).clutch : null), line: p => `ответ за ${sec(S(p).clutch)} до конца` },
    { title: 'Торопыга',
      score: p => (S(p).hasty === null ? null : -S(p).hasty), line: p => `в среднем ${sec(S(p).hasty)} до ошибки` },
    { title: 'Белая ворона',
      score: p => (S(p).crow >= 2 ? S(p).crow : null), line: p => plural(S(p).crow, 'ответ', 'ответа', 'ответов') + ', которые не выбрал больше никто' },
    { title: 'Камбэк вечера',
      score: p => (S(p).climb >= 2 ? S(p).climb : null), line: p => `плюс ${plural(S(p).climb, 'место', 'места', 'мест')} после экватора` },
    { title: 'Один в поле воин',
      score: p => S(p).lone || null, line: p => plural(S(p).lone, 'раз', 'раза', 'раз') + ' единственный верный ответ' },
    { title: 'Гирлянда без обрыва',
      score: p => (p.bestStreak >= 3 ? p.bestStreak : null), line: p => `${p.bestStreak} подряд` },
    { title: 'Мудрая черепаха',
      score: p => (slowEnough && S(p).right >= 3 ? S(p).fast : null), line: p => `в среднем ${sec(S(p).fast)} на раздумья` },
    { title: 'Партизан',
      score: p => (S(p).silent >= 2 ? S(p).silent : null), line: p => plural(S(p).silent, 'вопрос', 'вопроса', 'вопросов') + ' без ответа' },
    { title: 'Однолюб',
      score: p => (S(p).shapeN >= 4 && S(p).shapeN >= S(p).given * 0.45 ? S(p).shapeN : null), line: p => `${plural(S(p).shapeN, 'раз', 'раза', 'раз')} выбирает ${ORNAMENTS[S(p).shape]}` },
  ];

  const count = new Map(players.map(p => [p, 0]));
  const won = [];
  const best = n => {
    const list = players.map(p => [p, n.score(p)]).filter(([, v]) => v !== null);
    if (!list.length) return null;
    const top = Math.max(...list.map(([, v]) => v));
    // При ничьей титул уходит тому, у кого их меньше
    return list.filter(([, v]) => v === top).map(([p]) => p).sort((a, b) => count.get(a) - count.get(b) || b.score - a.score)[0];
  };
  const take = n => {
    const p = best(n);
    count.set(p, count.get(p) + 1);
    won.push({ title: n.title, line: n.line(p), playerId: p.id });
  };
  // Быстрострел и Снайпер всегда; дальше сначала те номинации, где победит кто-то новый
  let pool = nominations.filter(best);
  pool.filter(n => ['Быстрострел', 'Снайпер'].includes(n.title)).forEach(take);
  pool = pool.filter(n => !won.some(w => w.title === n.title));
  while (pool.length && won.length < limit) {
    const n = pool.find(x => count.get(best(x)) === 0) || (won.length < 5 ? pool[0] : null);
    if (!n) break;
    take(n);
    pool = pool.filter(x => x !== n);
  }
  won.sort((a, b) => (a.title === 'Быстрострел') - (b.title === 'Быстрострел')); // самый ожидаемый — под конец

  const titles = {};
  for (const w of won) (titles[w.playerId] ||= []).push({ title: w.title, line: w.line });
  let c = Math.floor(Math.random() * CONSOLATION.length);
  for (const p of players) {
    if (titles[p.id]) continue;
    const [title, line] = CONSOLATION[c++ % CONSOLATION.length];
    titles[p.id] = [{ title, line }];
  }
  return { nominations: won, titles };
}

export { computeAwards };
