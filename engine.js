// Логика игры. Работает в браузере ведущего; гости получают только то, что им можно видеть.
import { computeAwards } from './awards.js?v=2';

export const NAME_MAX = 14;
const MAX_PLAYERS = 40;
const WORD_MAX = 30;          // длина ответа для облака слов
const ONLINE_MS = 14000;      // сколько ждать весточки, прежде чем считать телефон уснувшим
const GRACE_MS = 900;         // запас на дорогу для ответов, отправленных в последнюю секунду

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Список идёт подряд: карточки раундов и шуток, вопросы, голосования, облака слов
export function parseQuiz(raw) {
  let round = null, no = 0;
  const rounds = (raw.questions || []).map((q, i) => {
    if (q.round) {
      round = { name: q.round, seconds: q.seconds, practice: !!q.practice, award: q.award || '', asked: 0 };
      if (!q.practice && !q.final) no++;
      return { kind: 'card', round, title: q.round, text: q.text || '', no: q.practice || q.final ? 0 : no, starts: true };
    }
    if (q.note) return { kind: 'card', title: q.note, text: q.text || '', no: 0, starts: false };
    if (!q.text) throw new Error(`строка ${i + 1}: нет текста`);
    const base = {
      text: q.text, fact: q.fact || '', seconds: q.seconds || (round && round.seconds) || raw.seconds || 20, x2: !!q.x2,
      practice: !!(round && round.practice), roundName: round ? round.name : '', award: round ? round.award : '', options: [], correct: [],
    };
    if (q.vote) return { ...base, kind: 'vote', practice: false };
    if (q.words) return { ...base, kind: 'words' };
    if (round) round.asked++;
    const num = round ? round.asked : i + 1;
    // «Правда или бред»: порядок кнопок всегда один и тот же
    if (typeof q.truth === 'boolean') return { ...base, kind: 'choice', num, round, options: [{ label: 'Правда' }, { label: 'Бред' }], correct: [q.truth ? 0 : 1] };
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4) {
      throw new Error(`строка ${i + 1}: нужно от 2 до 4 вариантов`);
    }
    // В файле правильный ответ всегда первый, здесь порядок перемешивается
    const order = shuffle(q.options.map((_, k) => k));
    return { ...base, kind: 'choice', num, round, options: order.map(k => ({ label: String(q.options[k]) })), correct: [order.indexOf(0)] };
  });
  // Сколько вопросов в раунде, известно только в конце
  for (const r of rounds) {
    r.of = r.round ? r.round.asked : rounds.length;
    if (r.kind === 'card' && r.round) r.seconds = r.round.seconds || raw.seconds || 20;
    delete r.round;
  }
  if (!rounds.some(r => r.kind !== 'card')) throw new Error('в файле нет вопросов');
  return { title: raw.title || 'Новогодний квиз', farewell: raw.farewell || '', rounds };
}

const cleanText = (s, max) => [...String(s || '').replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, max).join('').trim();
const cleanName = s => cleanText(s, NAME_MAX);

export class Game {
  // onChange вызывается после каждого изменения; saved — состояние после перезагрузки страницы
  constructor(rawQuiz, onChange, saved = null) {
    this.raw = rawQuiz;
    this.onChange = onChange;
    this.seen = new Map(); // id -> когда телефон последний раз отзывался
    this.s = saved || {
      phase: 'lobby', title: parseQuiz(rawQuiz).title, farewell: parseQuiz(rawQuiz).farewell, players: [], rounds: [], qi: -1, step: 0,
      openedAt: 0, endsAt: 0, awards: null, rev: 1,
    };
    if (saved) this.resume();
  }

  get round() { return this.s.rounds[this.s.qi]; }
  online(p) { return Date.now() - (this.seen.get(p.id) || 0) < ONLINE_MS; }
  rankOf(p) { return 1 + this.s.players.filter(o => o.score > p.score).length; }
  ranked() { return [...this.s.players].sort((a, b) => b.score - a.score); }

  phase(name) { clearTimeout(this.timer); this.s.phase = name; this.s.rev++; }
  after(ms, fn) { clearTimeout(this.timer); this.timer = setTimeout(fn, Math.max(0, ms)); }

  resume() {
    // Ведущий перезагрузил страницу посреди вопроса — продолжаем с того же места
    if (this.s.phase === 'read') this.after(this.s.endsAt - Date.now(), () => this.open());
    if (this.s.phase === 'answer') this.after(this.s.endsAt + GRACE_MS - Date.now(), () => this.reveal());
  }

  reset(p, joinedAt) { Object.assign(p, { score: 0, streak: 0, bestStreak: 0, answers: [], ranks: [], votes: 0, joinedAt }); }

  // ---------- Сообщения от телефонов ----------
  // Возвращает текст ошибки для входа или null
  receive(m) {
    if (!m || typeof m.id !== 'string' || m.id.length > 20) return null;
    const p = this.s.players.find(x => x.id === m.id);
    if (p) {
      const was = this.online(p);
      this.seen.set(p.id, Date.now());
      if (m.type === 'answer') this.answer(p, m);
      else if (!was) this.onChange();
      return null;
    }
    return m.type === 'join' ? this.join(m) : null;
  }

  join(m) {
    const { s } = this;
    const name = cleanName(m.name);
    if (!name) return 'Напиши имя, чтобы войти.';
    if (s.players.length >= MAX_PLAYERS) return `Мест больше нет: в игре уже ${MAX_PLAYERS} человек.`;
    if (s.players.some(p => p.name.toLowerCase() === name.toLowerCase())) return 'Такое имя уже занято. Добавь букву фамилии.';
    if (['award', 'podium', 'wall'].includes(s.phase)) return 'Игра уже закончилась. Подожди следующую.';
    const p = { id: m.id, name };
    // Опоздавшие считаются с ближайшего вопроса
    this.reset(p, s.phase === 'lobby' ? 0 : ['read', 'answer'].includes(s.phase) ? s.qi : s.qi + 1);
    s.players.push(p);
    this.seen.set(p.id, Date.now());
    this.onChange();
    return null;
  }

  answer(p, m) {
    const { s } = this;
    if (s.phase !== 'answer' || m.n !== s.qi + 1 || p.answers[s.qi]) return;
    const words = this.round.kind === 'words', text = words ? cleanText(m.text, WORD_MAX) : '';
    if (words ? !text : !Number.isInteger(m.choice) || !this.round.options[m.choice]) return;
    // Скорость меряет телефон гостя: так медленный интернет не отнимает очки.
    // Больше времени, чем реально прошло у ведущего, заявить нельзя.
    const passed = Math.min(Date.now() - s.openedAt, this.round.seconds * 1000);
    const ms = Math.round(Math.min(passed, Math.max(150, Number(m.ms) || passed)));
    p.answers[s.qi] = { choice: words ? -1 : m.choice, ms, correct: false, points: 0, ...(words && { text }) };
    this.onChange();
    this.checkAll();
  }

  checkAll() {
    if (this.s.phase !== 'answer') return;
    const active = this.s.players.filter(p => this.online(p));
    if (active.length && active.every(p => p.answers[this.s.qi])) this.after(700, () => this.reveal());
  }

  kick(id) {
    if (this.s.phase !== 'lobby') return;
    this.s.players = this.s.players.filter(p => p.id !== id);
    this.onChange();
  }

  // ---------- Ход игры ----------
  next(rev) {
    const { s } = this;
    if (rev !== undefined && rev !== s.rev) return; // двойное нажатие не проскочит экран
    switch (s.phase) {
      case 'lobby': if (!s.players.length) return; this.start(); break;
      case 'answer': return this.reveal();
      case 'reveal':
        if (this.scoresNext()) this.phase('scores');
        else this.nextQuestion();
        break;
      case 'card': case 'scores': this.nextQuestion(); break;
      case 'award':
        if (s.step < s.awards.nominations.length - 1) { s.step++; s.rev++; } else this.phase('podium');
        break;
      case 'podium': this.phase('wall'); break;
      case 'wall': this.toLobby(); break;
      default: return;
    }
    this.onChange();
  }

  toLobby() {
    this.s.players.forEach(p => this.reset(p, 0));
    Object.assign(this.s, { rounds: [], qi: -1, step: 0, awards: null });
    this.phase('lobby');
  }

  start() {
    this.s.players.forEach(p => this.reset(p, 0));
    Object.assign(this.s, { rounds: parseQuiz(this.raw).rounds, qi: -1, step: 0, awards: null });
    this.nextQuestion();
  }

  // Таблица очков — на стыке раундов, если до него уже играли на очки. Перед титулами её нет: интрига
  scoresNext() {
    const { s } = this, next = s.rounds[s.qi + 1];
    return !!(next && next.starts && s.rounds.slice(0, s.qi + 1).some(r => r.kind === 'vote' || (r.kind === 'choice' && !r.practice)));
  }

  // Голосование «кто из нас» имеет смысл хотя бы втроём
  dropVotes(at) {
    const { s } = this;
    while (s.rounds[at] && s.rounds[at].kind === 'vote' && s.players.length < 3) s.rounds.splice(at, 1);
  }

  saveRanks() { for (const p of this.s.players) p.ranks[this.s.qi] = this.rankOf(p); }

  nextQuestion() {
    const { s } = this;
    s.qi++;
    this.dropVotes(s.qi);
    const r = this.round;
    if (!r) return this.finale();
    if (r.kind === 'card') { this.saveRanks(); this.dropVotes(s.qi + 1); return this.phase('card'); }
    if (r.kind === 'vote') r.options = s.players.map(p => ({ label: p.name, playerId: p.id }));
    this.phase('read');
    const ms = 2500 + r.text.length * 35;
    s.endsAt = Date.now() + ms;
    this.after(ms, () => this.open());
  }

  open() {
    const { s } = this;
    if (s.phase !== 'read') return;
    this.phase('answer');
    s.openedAt = Date.now();
    s.endsAt = s.openedAt + this.round.seconds * 1000;
    this.after(this.round.seconds * 1000 + GRACE_MS, () => this.reveal());
    this.onChange();
  }

  counts() {
    const c = this.round.options.map(() => 0);
    for (const p of this.s.players) if (p.answers[this.s.qi]) c[p.answers[this.s.qi].choice]++;
    return c;
  }

  reveal() {
    const { s } = this;
    if (s.phase !== 'answer') return;
    const r = this.round;
    if (r.kind === 'vote') {
      const c = this.counts();
      const top = Math.max(...c);
      r.correct = top > 0 ? c.flatMap((n, i) => (n === top ? [i] : [])) : [];
      c.forEach((n, i) => {
        const target = s.players.find(p => p.id === r.options[i].playerId);
        if (target) target.votes += n;
      });
    }
    for (const p of s.players) {
      const a = p.answers[s.qi];
      if (a) {
        a.correct = r.correct.includes(a.choice);
        if (a.correct && r.kind === 'vote') a.points = 500;
        if (a.correct && r.kind === 'choice' && !r.practice) {
          p.streak++;
          p.bestStreak = Math.max(p.bestStreak, p.streak);
          const left = Math.max(0, 1 - a.ms / (r.seconds * 1000));
          a.points = Math.round((500 + 500 * left) / 10) * 10 + 50 * Math.min(p.streak - 1, 4);
        }
        if (r.x2) a.points *= 2;
        p.score += a.points;
      }
      if (r.kind === 'choice' && !r.practice && !(a && a.correct)) p.streak = 0;
    }
    this.saveRanks();
    this.dropVotes(s.qi + 1);
    this.phase('reveal');
    this.onChange();
  }

  finale() {
    this.s.awards = computeAwards(this.s.players, this.s.rounds);
    this.s.step = 0;
    this.phase(this.s.awards.nominations.length ? 'award' : 'podium');
  }

  // Подпись кнопки «дальше»
  nextLabel() {
    const { s } = this, next = s.rounds[s.qi + 1];
    if (s.phase === 'card') return this.round.starts ? 'Начать раунд' : 'Дальше';
    if (s.phase === 'scores') return 'Следующий раунд';
    if (s.phase !== 'reveal') return '';
    return !next ? 'К титулам' : this.scoresNext() ? 'Кто впереди' : next.kind === 'choice' ? 'Следующий вопрос' : 'Дальше';
  }

  // Одинаковые слова складываются, регистр не важен
  words() {
    const m = new Map();
    for (const p of this.s.players) {
      const t = p.answers[this.s.qi]?.text;
      if (!t) continue;
      const k = t.toLowerCase().replace(/ё/g, 'е').replace(/[.!]+$/, '');
      const w = m.get(k) || { text: t, n: 0 };
      w.n++; m.set(k, w);
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }

  // ---------- Что видно на экранах ----------
  // Уходит всем телефонам. До раскрытия здесь нет ни правильного ответа, ни чужих вариантов.
  view() {
    const { s } = this;
    const r = this.round;
    const live = ['read', 'answer', 'reveal'].includes(s.phase);
    const shown = s.phase === 'reveal';
    const v = {
      phase: s.phase, rev: s.rev, title: s.title, next: this.nextLabel(),
      remaining: ['read', 'answer'].includes(s.phase) ? Math.max(0, s.endsAt - Date.now()) : 0,
      q: live && r ? {
        n: s.qi + 1, num: r.num, of: r.of, practice: r.practice, kind: r.kind, text: r.text, seconds: r.seconds, x2: r.x2,
        options: s.phase === 'read' ? [] : r.options.map(o => ({ label: o.label, playerId: o.playerId })),
      } : null,
      players: s.players.map(p => {
        const a = p.answers[s.qi];
        const o = { id: p.id, name: p.name, score: p.score, rank: this.rankOf(p), online: this.online(p), answered: live && !!a };
        if (shown) Object.assign(o, { choice: a ? a.choice : null, correct: !!a && a.correct, points: a ? a.points : 0, ms: a ? a.ms : null, streak: p.streak });
        return o;
      }),
    };
    if (shown) {
      v.correct = r.correct;
      v.counts = this.counts();
      v.fact = r.fact;
      const right = v.players.filter(p => p.correct).sort((a, b) => a.ms - b.ms);
      v.fastest = r.kind === 'choice' && right[0] ? { name: right[0].name, ms: right[0].ms } : null;
    }
    if (s.phase === 'card') v.card = { title: r.title, text: r.text, no: r.no, of: r.starts ? r.of : 0, seconds: r.seconds };
    if (shown && r.kind === 'words') v.words = this.words();
    if (s.phase === 'scores') {
      v.board = this.ranked().slice(0, 8).map(p => ({ name: p.name, score: p.score, rank: this.rankOf(p) }));
    }
    if (s.phase === 'award') {
      const n = s.awards.nominations[s.step];
      const p = s.players.find(x => x.id === n.playerId);
      v.award = { ...n, name: p ? p.name : 'Гость', step: s.step + 1, total: s.awards.nominations.length };
    }
    if (s.phase === 'wall') Object.assign(v, { titles: s.awards.titles, farewell: s.farewell });
    return v;
  }
}
