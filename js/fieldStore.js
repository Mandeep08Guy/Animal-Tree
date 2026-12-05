/**
 * TerraFauna // Client-Only Field Journal Store
 * Manages local Life-List sightings and Call ID Quiz statistics in browser localStorage.
 */

const LIFELIST_KEY = 'terrafauna_lifelist_v1';
const QUIZ_STATS_KEY = 'terrafauna_quiz_stats_v1';

class FieldJournalStore {
  loadLifeList() {
    try {
      const raw = localStorage.getItem(LIFELIST_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return parsed;
    } catch {
      return {};
    }
  }

  saveLifeList(map) {
    try {
      localStorage.setItem(LIFELIST_KEY, JSON.stringify(map || {}));
      return true;
    } catch {
      return false;
    }
  }

  isSpotted(speciesId) {
    if (!speciesId) return false;
    const map = this.loadLifeList();
    return Boolean(map[speciesId]);
  }

  getSighting(speciesId) {
    if (!speciesId) return null;
    const map = this.loadLifeList();
    return map[speciesId] || null;
  }

  getSpottedIds() {
    const map = this.loadLifeList();
    return Object.keys(map).filter((k) => Boolean(map[k]));
  }

  getSpottedCount() {
    return this.getSpottedIds().length;
  }

  toggleSpotted(speciesId, note = '') {
    if (!speciesId) return { spotted: false, record: null };
    const map = this.loadLifeList();
    if (map[speciesId]) {
      delete map[speciesId];
      this.saveLifeList(map);
      return { spotted: false, record: null };
    }
    const today = new Date().toISOString().slice(0, 10);
    const record = {
      spottedAt: today,
      count: 1,
      note: String(note || '').trim().slice(0, 200)
    };
    map[speciesId] = record;
    this.saveLifeList(map);
    return { spotted: true, record };
  }

  updateSighting(speciesId, { spottedAt, note, count } = {}) {
    if (!speciesId) return null;
    const map = this.loadLifeList();
    const existing = map[speciesId] || {
      spottedAt: new Date().toISOString().slice(0, 10),
      count: 1,
      note: ''
    };
    const next = {
      spottedAt: String(spottedAt || existing.spottedAt || '').trim() || new Date().toISOString().slice(0, 10),
      count: Math.max(1, Number(count ?? existing.count) || 1),
      note: String(note !== undefined ? note : existing.note).trim().slice(0, 200)
    };
    map[speciesId] = next;
    this.saveLifeList(map);
    return next;
  }

  mergeLifeList(incomingMap) {
    if (!incomingMap || typeof incomingMap !== 'object' || Array.isArray(incomingMap)) return 0;
    const current = this.loadLifeList();
    let added = 0;
    for (const [id, rec] of Object.entries(incomingMap)) {
      if (!id || typeof id !== 'string' || !rec || typeof rec !== 'object') continue;
      if (!current[id]) {
        current[id] = {
          spottedAt: String(rec.spottedAt || new Date().toISOString().slice(0, 10)).slice(0, 20),
          count: Math.max(1, Number(rec.count) || 1),
          note: String(rec.note || '').trim().slice(0, 200)
        };
        added += 1;
      }
    }
    this.saveLifeList(current);
    return added;
  }

  loadQuizStats() {
    try {
      const raw = localStorage.getItem(QUIZ_STATS_KEY);
      if (!raw) return { played: 0, correct: 0, streak: 0, bestStreak: 0 };
      const parsed = JSON.parse(raw);
      return {
        played: Number(parsed?.played) || 0,
        correct: Number(parsed?.correct) || 0,
        streak: Number(parsed?.streak) || 0,
        bestStreak: Number(parsed?.bestStreak) || 0
      };
    } catch {
      return { played: 0, correct: 0, streak: 0, bestStreak: 0 };
    }
  }

  recordQuizResult(isCorrect) {
    const stats = this.loadQuizStats();
    stats.played += 1;
    if (isCorrect) {
      stats.correct += 1;
      stats.streak += 1;
      stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
    } else {
      stats.streak = 0;
    }
    try {
      localStorage.setItem(QUIZ_STATS_KEY, JSON.stringify(stats));
    } catch {}
    return stats;
  }

  resetQuizStats() {
    const blank = { played: 0, correct: 0, streak: 0, bestStreak: 0 };
    try {
      localStorage.setItem(QUIZ_STATS_KEY, JSON.stringify(blank));
    } catch {}
    return blank;
  }
}

export const fieldStore = new FieldJournalStore();
