// Guided tour for the island: ordered steps a recruiter can follow, visited boards and achievements.
// Pure logic and persistence, no three.js and no DOM: the UI lives in src/components/VillageWorld.tsx.
//
// A step is done once the boards it asks for have been opened, in any order, so a visitor who jumps
// straight to Contact from the menu still gets that step ticked. The current step is the first one
// not done yet; next() names the board the compass should point at for it.
//
// usage:
//   const quest = createQuest({ storage: window.localStorage });
//   const off = quest.onChange((state, unlocked) => { ... });
//   quest.visit('project:sobatpart'); // from onOpen(id)
//   quest.next((id) => distanceTo(id)); // nearest board that still counts for the current step

export const STORAGE_KEY = 'village-quest-v1';

export const PROJECT_IDS = [
  'edunusa',
  'sobatpart',
  'istana-block',
  'asapify',
  'mgmp',
  'zaina-shop',
  'instrumeta',
  'heliyon-research',
  'dkn',
].map((s) => `project:${s}`);

export const SKILL_IDS = ['origins', 'servers', 'delivery', 'apps'].map((g) => `skills:${g}`);

export const BOARD_IDS = ['about', ...PROJECT_IDS, ...SKILL_IDS, 'experience', 'contact'];

/** Tour steps, in the order a recruiter would read them. `need` boards out of `targets` complete one. */
export const STEPS = [
  { id: 'about', targets: ['about'], need: 1 },
  { id: 'projects', targets: PROJECT_IDS, need: 3 },
  { id: 'skills', targets: SKILL_IDS, need: 1 },
  { id: 'experience', targets: ['experience'], need: 1 },
  { id: 'contact', targets: ['contact'], need: 1 },
];

/** Achievements, each unlocked once and kept. */
export const ACHIEVEMENTS = ['first', 'explorer', 'fullstack', 'complete'];

const KNOWN = new Set(BOARD_IDS);

function emptyData() {
  return { visited: [], achievements: [], hidden: false, collapsed: false };
}

/** Reads saved progress, keeping only known ids, so an old or edited entry can't break the tour. */
export function parseSaved(raw) {
  const out = emptyData();
  if (typeof raw !== 'string' || !raw) return out;
  let data;
  try {
    data = JSON.parse(raw);
  } catch (_) {
    return out;
  }
  if (!data || typeof data !== 'object') return out;
  if (Array.isArray(data.visited)) {
    out.visited = [...new Set(data.visited.filter((id) => typeof id === 'string' && KNOWN.has(id)))];
  }
  if (Array.isArray(data.achievements)) {
    out.achievements = [...new Set(data.achievements.filter((a) => ACHIEVEMENTS.includes(a)))];
  }
  out.hidden = data.hidden === true;
  out.collapsed = data.collapsed === true;
  return out;
}

function stepStatus(step, visited) {
  const have = step.targets.reduce((n, id) => n + (visited.has(id) ? 1 : 0), 0);
  return { id: step.id, need: step.need, have: Math.min(have, step.need), done: have >= step.need };
}

function earned(visited, steps) {
  const out = [];
  if (visited.size > 0) out.push('first');
  if (PROJECT_IDS.every((id) => visited.has(id))) out.push('explorer');
  if (SKILL_IDS.every((id) => visited.has(id))) out.push('fullstack');
  if (steps.every((s) => s.done)) out.push('complete');
  return out;
}

/**
 * @param {{ storage?: { getItem(k: string): string | null, setItem(k: string, v: string): void, removeItem?(k: string): void } | null }} [opts]
 */
export function createQuest({ storage = null } = {}) {
  let data = emptyData();
  try {
    data = parseSaved(storage?.getItem(STORAGE_KEY) ?? null);
  } catch (_) {
    /* storage may be blocked */
  }
  const visited = new Set(data.visited);
  const achievements = new Set(data.achievements);
  const listeners = new Set();

  const save = () => {
    try {
      storage?.setItem(
        STORAGE_KEY,
        JSON.stringify({
          visited: [...visited],
          achievements: [...achievements],
          hidden: data.hidden,
          collapsed: data.collapsed,
        }),
      );
    } catch (_) {
      /* storage may be full or blocked; the tour still works for this visit */
    }
  };

  const state = () => {
    const steps = STEPS.map((s) => stepStatus(s, visited));
    const current = steps.findIndex((s) => !s.done);
    const done = steps.filter((s) => s.done).length;
    return {
      visited: [...visited],
      steps,
      current,
      step: current >= 0 ? steps[current] : null,
      done,
      total: steps.length,
      complete: current < 0,
      achievements: ACHIEVEMENTS.filter((a) => achievements.has(a)),
      hidden: data.hidden,
      collapsed: data.collapsed,
    };
  };

  const emit = (unlocked = []) => {
    const s = state();
    for (const cb of listeners) {
      try {
        cb(s, unlocked);
      } catch (err) {
        console.warn('quest: listener failed', err);
      }
    }
  };

  // progress saved before an achievement existed still earns it, without a toast
  const silent = earned(visited, state().steps).filter((a) => !achievements.has(a));
  if (silent.length) {
    for (const a of silent) achievements.add(a);
    save();
  }

  return {
    /**
     * Record that a board was opened. Unknown ids are ignored.
     * @returns {{ added: boolean, unlocked: string[] }}
     */
    visit(id) {
      if (!KNOWN.has(id) || visited.has(id)) return { added: false, unlocked: [] };
      visited.add(id);
      const unlocked = earned(visited, state().steps).filter((a) => !achievements.has(a));
      for (const a of unlocked) achievements.add(a);
      save();
      emit(unlocked);
      return { added: true, unlocked };
    },
    state,
    /**
     * The board to head for next: for the current step, the unvisited target nearest by `distance`
     * (when given and finite), else the first unvisited one in order. null once the tour is done.
     * @param {(id: string) => number | null | undefined} [distance]
     */
    next(distance) {
      const step = STEPS.find((s) => !stepStatus(s, visited).done);
      if (!step) return null;
      const open = step.targets.filter((id) => !visited.has(id));
      if (!open.length) return null;
      if (typeof distance !== 'function' || open.length === 1) return open[0];
      let best = null;
      let bestD = Number.POSITIVE_INFINITY;
      for (const id of open) {
        let d;
        try {
          d = distance(id);
        } catch (_) {
          d = null;
        }
        if (typeof d === 'number' && Number.isFinite(d) && d < bestD) {
          bestD = d;
          best = id;
        }
      }
      return best ?? open[0];
    },
    /** Hide the tour (Skip tour) or bring it back. Remembered. */
    setHidden(v) {
      if (data.hidden === Boolean(v)) return;
      data.hidden = Boolean(v);
      save();
      emit();
    },
    /** Card folded to a chip. Remembered. */
    setCollapsed(v) {
      if (data.collapsed === Boolean(v)) return;
      data.collapsed = Boolean(v);
      save();
      emit();
    },
    /** Forget everything: visited boards, achievements and the hidden/collapsed choices. */
    reset() {
      visited.clear();
      achievements.clear();
      data = emptyData();
      try {
        storage?.removeItem ? storage.removeItem(STORAGE_KEY) : storage?.setItem(STORAGE_KEY, '');
      } catch (_) {
        /* storage may be blocked */
      }
      emit();
    },
    /** @returns {() => void} unsubscribe */
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
