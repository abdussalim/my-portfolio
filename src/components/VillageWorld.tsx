'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { type Project, projects } from '@/content/projects';
import { site } from '@/content/site';
import { getDeviceTier, probeDeviceTier } from '@/perf/deviceTier.js';
import { createQuest } from '@/village/quest.js';
import { currentSeason, seasonGreeting } from '@/village/seasons.js';
import { useLanguage } from './LanguageProvider';

// Same slugs as HOUSES in src/village/layout.js, in the site's own order.
const ON_MAP = new Set([
  'edunusa',
  'sobatpart',
  'istana-block',
  'asapify',
  'mgmp',
  'zaina-shop',
  'instrumeta',
  'heliyon-research',
  'dkn',
]);
const mapProjects = projects.filter((p) => ON_MAP.has(p.slug));

// Skill groups, same ids as SKILLS[].group in layout.js. Skill names come from the site's own lists.
const SKILL_GROUPS = [
  {
    id: 'origins',
    models: ['skill-microcontroller', 'skill-survey'],
    tags: ['Physics', 'IoT', 'Microcontrollers', 'Sensors', 'GPS field survey', 'Spatial data'],
  },
  {
    id: 'servers',
    models: ['skill-server-rack', 'skill-containers'],
    tags: ['Proxmox', 'Docker', 'Kubernetes', 'Argo CD', 'Cloudflare', 'AWS', 'GCP'],
  },
  {
    id: 'delivery',
    models: ['skill-pipeline', 'skill-vault'],
    tags: ['GitHub Actions', 'Traefik', 'Kong', 'HashiCorp Vault', 'Terraform'],
  },
  {
    id: 'apps',
    models: ['skill-laptop', 'skill-database'],
    tags: [
      'React',
      'Next.js',
      'SvelteKit',
      'TypeScript',
      'Go',
      'NestJS',
      'PostgreSQL',
      'Prometheus / Grafana',
    ],
  },
] as const;
const ROLES = ['roleIb', 'role0', 'role1', 'role2', 'role3'] as const;

type Mode = 'pending' | 'loading' | 'live' | 'poster';
type WorldApi = {
  ready: Promise<void>;
  setNight: (v: boolean) => void;
  setLabels: (l: Record<string, string>) => void;
  goTo: (id: string) => boolean;
  interact: () => void;
  zoom: (f: number) => void;
  setPlaying: (v: boolean) => void;
  close: () => void;
  destroy: () => void;
  /** read every frame by the sound (src/village/audio.js); may be missing on an older world */
  audioState?: () => AudioState | null;
  // guided tour and time of day; optional, an older world has none of them
  /** where a board is from the player: ground distance, height difference, angle on the ground relative to the camera's view (radians, 0 ahead, + right), whether it is on screen */
  navInfo?: (id: string) => NavInfo | null;
  /** boards already read, so the world can mark them */
  setVisited?: (ids: string[]) => void;
  /** the board the tour points at, or null for none */
  setGoal?: (id: string | null) => void;
  setTimeMode?: (m: TimeMode) => void;
  timeMode?: () => TimeMode;
};
type NavInfo = { dist: number; dy: number; angle: number; onScreen: boolean };
type TimeMode = 'auto' | 'day' | 'night';
const TIME_MODES: TimeMode[] = ['auto', 'day', 'night'];
const TIME_KEY = 'village-time';
type Quest = ReturnType<typeof createQuest>;
type QuestState = ReturnType<Quest['state']>;
/** the compass hides once the goal is on screen and this close (metres) */
const COMPASS_NEAR = 6;

/** Night by the Jakarta clock (18:00 to 06:00), for a world that has no auto time of its own. */
function jakartaNight(now = Date.now()) {
  const h = new Date(now + 7 * 3600000).getUTCHours();
  return h >= 18 || h < 6;
}

/** `{name}` placeholders in a translated string. */
function fill(text: string, vars: Record<string, string | number>) {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
type AudioState = {
  x: number;
  y: number;
  z: number;
  /** camera yaw, radians; 0: camera south of the player looking north */
  yaw: number;
  speed: number;
  running: boolean;
  air: boolean;
  landed: boolean;
  surface: 'grass' | 'dirt' | 'stone' | 'wood' | 'water';
  night: number;
  playing: boolean;
  focus: string | null;
};
type VillageAudio = {
  start: () => void;
  setMuted: (b: boolean) => void;
  readonly muted: boolean;
  setActive: (b: boolean) => void;
  update: (dt: number) => void;
  dispose: () => void;
};
const SOUND_KEY = 'village-sound';

/** Renderer settings per device tier. Phones keep the full 3D village: one 1024 sun shadow map, no bloom or post passes, pixel ratio capped. */
function worldQuality(tier: string, forced: boolean) {
  // art: the world's shading level. outlines is no longer drawn; it stays as the tier marker grass.js reads.
  if (tier === 'high')
    return {
      maxPixelRatio: 2,
      shadows: true,
      shadowMapSize: 2048,
      antialias: true,
      bloom: true,
      outlines: true,
      lowRes: false,
      art: 'high' as const,
    };
  if (tier === 'mid')
    return {
      maxPixelRatio: 1.75,
      shadows: true, // one 1024 sun shadow map that follows the player
      shadowMapSize: 1024,
      antialias: true,
      bloom: false,
      outlines: true,
      lowRes: true,
      art: 'mid' as const,
    };
  return {
    maxPixelRatio: forced ? 1 : 1.25,
    shadows: false,
    antialias: false,
    bloom: false,
    outlines: false,
    lowRes: true,
  };
}

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function VillageWorld({ openCase }: { openCase: (slug: string) => void }) {
  const { lang, t, loc } = useLanguage();
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<WorldApi | null>(null);
  // sound: made once the world is ready, started by a gesture (Start exploring, the joystick, the sound chip)
  const audioRef = useRef<VillageAudio | null>(null);
  const soundStartRef = useRef(false);
  const onScreenRef = useRef(true);
  const [soundOn, setSoundOn] = useState(true);
  const [mode, setMode] = useState<Mode>('pending');
  const [progress, setProgress] = useState(0);
  const [timeMode, setTimeMode] = useState<TimeMode>('auto');
  // what the sky shows in Auto, read from the world now and then (it flips twice a day at most)
  const [autoNight, setAutoNight] = useState(false);
  const night = timeMode === 'night' || (timeMode === 'auto' && autoNight);
  // guided tour: quest logic in src/village/quest.js; the compass is driven per frame through refs, not state
  const questRef = useRef<Quest | null>(null);
  const [qs, setQs] = useState<QuestState | null>(null);
  const [goal, setGoal] = useState<string | null>(null);
  const goalRef = useRef<string | null>(null);
  const [hasNav, setHasNav] = useState(false);
  const compassRef = useRef<HTMLDivElement>(null);
  const arrowRef = useRef<HTMLSpanElement>(null);
  const distRef = useRef<HTMLSpanElement>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastQueue = useRef<string[]>([]);
  // where keyboard focus goes after the card folds, unfolds or is skipped (the button pressed is gone)
  const questFocus = useRef<'fold' | 'card' | 'menu' | null>(null);
  const foldRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const [want3d, setWant3d] = useState(false);
  const [near, setNear] = useState<string | null>(null);
  const [panel, setPanel] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [moved, setMoved] = useState(false);
  // play mode: the village fills the screen and the page stops scrolling, so touch drags only steer the game
  const [playing, setPlaying] = useState(false);
  // holiday on the island (Christmas, New Year, Imlek, Lebaran, 17 Agustus), read on the client by Jakarta date
  const [season, setSeason] = useState<string | null>(null);
  useEffect(() => setSeason(currentSeason()), []);
  useEffect(() => {
    try {
      setSoundOn(window.localStorage.getItem(SOUND_KEY) !== 'off');
      const tm = window.localStorage.getItem(TIME_KEY) as TimeMode | null;
      if (tm && TIME_MODES.includes(tm)) setTimeMode(tm);
    } catch (_) {
      /* storage may be blocked */
    }
  }, []);
  const cycleTime = () => {
    const next = TIME_MODES[(TIME_MODES.indexOf(timeMode) + 1) % TIME_MODES.length];
    setTimeMode(next);
    try {
      window.localStorage.setItem(TIME_KEY, next);
    } catch (_) {
      /* storage may be blocked */
    }
  };

  // the tour's progress lives in localStorage; achievements queue up as small toasts
  useEffect(() => {
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch (_) {
      /* storage may be blocked: the tour still runs for this visit */
    }
    const quest = createQuest({ storage });
    questRef.current = quest;
    setQs(quest.state());
    const off = quest.onChange((s: QuestState, unlocked: string[]) => {
      setQs(s);
      if (unlocked.length && !s.hidden) {
        toastQueue.current.push(...unlocked);
        setToast((cur) => cur ?? toastQueue.current.shift() ?? null);
      }
    });
    return () => {
      off();
      questRef.current = null;
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(toastQueue.current.shift() ?? null), 3000);
    return () => window.clearTimeout(id);
  }, [toast]);
  /** Call only inside a user gesture: browsers let sound start from one. */
  const startSound = () => {
    soundStartRef.current = true;
    audioRef.current?.start();
  };
  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    try {
      window.localStorage.setItem(SOUND_KEY, next ? 'on' : 'off');
    } catch (_) {
      /* storage may be blocked */
    }
    audioRef.current?.setMuted(!next);
    if (next) startSound();
  };
  const greeting = season ? seasonGreeting(season, lang) : null;

  const labelText = useCallback(() => {
    const out: Record<string, string> = {
      about: t('village.about'),
      experience: t('exp.kicker'),
      contact: t('contact.kicker'),
    };
    for (const p of mapProjects) out[`project:${p.slug}`] = p.name;
    for (const g of SKILL_GROUPS) out[`skills:${g.id}`] = t(`skills.${g.id}.short`);
    return out;
  }, [t]);
  const labelRef = useRef(labelText);
  labelRef.current = labelText;

  // Mount the 3D village after the page has loaded. Low-tier devices get the board list unless they ask for 3D.
  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const overlay = overlayRef.current;
    if (!root || !canvas || !overlay) return;
    getDeviceTier();
    let disposed = false;
    let idle = 0;

    const mount = () => {
      if (disposed) return;
      const tier = probeDeviceTier();
      if (tier === 'low' && !want3d) {
        setMode('poster');
        return;
      }
      setMode('loading');
      // the island model (the largest, ~0.6 MB) starts downloading now, alongside the world's code, not after it
      // (same-origin fetch, as the model loader asks for them, so the browser hands over the preloaded bytes)
      for (const href of ['/models/village.glb']) {
        if (document.head.querySelector(`link[rel="preload"][href="${href}"]`)) continue;
        const l = document.createElement('link');
        l.rel = 'preload';
        l.as = 'fetch';
        l.href = href;
        l.crossOrigin = 'anonymous';
        document.head.appendChild(l);
      }
      // the sound module loads alongside the world; it is small and optional
      const audioModule = import('@/village/audio.js').catch(() => null);
      const makeAudio = () =>
        audioModule.then((m) => {
          if (disposed || !m || audioRef.current) return;
          const audio = m.createAudio({
            getState: () => apiRef.current?.audioState?.() ?? null,
            season: currentSeason(),
          }) as VillageAudio;
          audio.setActive(onScreenRef.current);
          audioRef.current = audio;
          if (soundStartRef.current) audio.start();
        });
      import('@/village/world.js')
        .then(({ initVillage }) => {
          if (disposed) return;
          const api = initVillage({
            canvas,
            root,
            overlay,
            quality: worldQuality(tier, want3d),
            reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
            labels: labelRef.current(),
            onNear: (it: { id: string } | null) => setNear(it?.id ?? null),
            onOpen: (id: string) => setPanel(id),
            onProgress: setProgress,
            onReady: () => {
              setMode('live');
              void makeAudio();
            },
            onPlay: () => {
              // the joystick's touch is the gesture that may start the sound
              soundStartRef.current = true;
              audioRef.current?.start();
              setMoved(true);
              setPlaying(true);
            },
          }) as WorldApi;
          apiRef.current = api;
          if (window.location.search.includes('debug'))
            (window as unknown as { __village: WorldApi }).__village = api;
          api.ready.catch((err: unknown) => {
            console.warn('village: 3D unavailable, showing the board list', err);
            setMode('poster');
          });
        })
        .catch((err) => {
          console.warn('village: 3D unavailable, showing the board list', err);
          setMode('poster');
        });
    };

    const schedule = () => {
      if (typeof window.requestIdleCallback === 'function')
        idle = window.requestIdleCallback(mount, { timeout: 1500 });
      else idle = window.setTimeout(mount, 300);
    };
    if (document.readyState === 'complete') schedule();
    else window.addEventListener('load', schedule, { once: true });

    return () => {
      disposed = true;
      window.removeEventListener('load', schedule);
      if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idle);
      window.clearTimeout(idle);
      apiRef.current?.destroy();
      apiRef.current = null;
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, [want3d]);

  // fade the sound out while the village is scrolled off screen
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver !== 'function') return;
    const io = new IntersectionObserver(
      ([e]) => {
        onScreenRef.current = e.isIntersecting;
        audioRef.current?.setActive(e.isIntersecting);
      },
      { threshold: 0.15 },
    );
    io.observe(root);
    return () => io.disconnect();
  }, []);

  // time of day: Auto follows the world's own clock; an older world only knows day or night
  useEffect(() => {
    const api = apiRef.current;
    if (mode !== 'live' || !api) return;
    const own = typeof api.setTimeMode === 'function';
    let fallbackNight = timeMode === 'night' || (timeMode === 'auto' && jakartaNight());
    if (own) api.setTimeMode?.(timeMode);
    else api.setNight(fallbackNight);
    if (timeMode !== 'auto') return;
    const read = () => {
      if (own) {
        const mix = apiRef.current?.audioState?.()?.night;
        setAutoNight(typeof mix === 'number' ? mix > 0.5 : jakartaNight());
        return;
      }
      // an older world: Auto is the Jakarta clock, set only when it flips
      const n = jakartaNight();
      if (n !== fallbackNight) {
        fallbackNight = n;
        api.setNight(n);
      }
      setAutoNight(n);
    };
    read();
    const id = window.setInterval(read, 2000);
    return () => window.clearInterval(id);
  }, [timeMode, mode]);

  useEffect(() => {
    if (mode === 'live') setHasNav(typeof apiRef.current?.navInfo === 'function');
  }, [mode]);

  // every board opened counts for the tour, from the world, the menu or the board list
  useEffect(() => {
    if (panel) questRef.current?.visit(panel);
  }, [panel]);

  const visitedKey = qs ? qs.visited.join(',') : '';
  useEffect(() => {
    if (mode !== 'live') return;
    apiRef.current?.setVisited?.(visitedKey ? visitedKey.split(',') : []);
  }, [mode, visitedKey]);

  useEffect(() => {
    const where = questFocus.current;
    if (!where || !qs) return;
    questFocus.current = null;
    if (where === 'fold') foldRef.current?.focus();
    else if (where === 'card') cardRef.current?.querySelector('button')?.focus();
    else menuBtnRef.current?.focus();
  }, [qs]);

  const tourOn = !!qs && !qs.hidden && !qs.complete;
  /** The board the tour points at now: for "3 projects", the nearest one not read yet. */
  const pickGoal = useCallback(() => {
    const quest = questRef.current;
    const api = apiRef.current;
    if (!quest) return null;
    const s = quest.state();
    if (s.hidden || s.complete) return null;
    const nav = api?.navInfo;
    return quest.next(nav ? (id: string) => nav(id)?.dist ?? null : undefined) as string | null;
  }, []);
  const applyGoal = useCallback((g: string | null) => {
    if (g === goalRef.current) return;
    goalRef.current = g;
    setGoal(g);
    apiRef.current?.setGoal?.(g);
  }, []);
  /** Re-check the nearest target while walking; switch only when another is clearly closer, so the arrow doesn't flicker. */
  const refreshGoal = useCallback(() => {
    const g = pickGoal();
    const cur = goalRef.current;
    const nav = apiRef.current?.navInfo;
    if (g && cur && g !== cur && nav && !questRef.current?.state().visited.includes(cur)) {
      const a = nav(cur)?.dist;
      const b = nav(g)?.dist;
      if (typeof a === 'number' && typeof b === 'number' && b + 3 > a) return;
    }
    applyGoal(g);
  }, [pickGoal, applyGoal]);
  const stepKey = qs ? `${qs.current}:${qs.hidden}:${visitedKey}` : '';
  useEffect(() => {
    if (mode !== 'live' || !stepKey) return;
    applyGoal(pickGoal());
  }, [mode, stepKey, pickGoal, applyGoal]);

  // Compass: one rAF loop while playing with a goal; it writes a transform and a distance, never React state
  // (bar a goal change, checked about once a second, when another project becomes the nearest).
  const compassOn = mode === 'live' && playing && tourOn && hasNav && !!goal;
  useEffect(() => {
    if (!compassOn) return;
    let raf = 0;
    let frame = 0;
    let lastDist = '';
    let shown = '';
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const el = compassRef.current;
      const id = goalRef.current;
      const nav = apiRef.current?.navInfo;
      if (!el || !id || !nav) return;
      if (++frame % 60 === 0) refreshGoal();
      let info: NavInfo | null = null;
      try {
        info = nav(id);
      } catch (_) {
        info = null;
      }
      const show = !!info && Number.isFinite(info.angle) && !(info.onScreen && info.dist < COMPASS_NEAR);
      const s = show ? '1' : '0';
      if (s !== shown) {
        shown = s;
        el.dataset.show = s;
      }
      if (!show || !info) return;
      if (arrowRef.current) arrowRef.current.style.transform = `rotate(${info.angle}rad)`;
      const climb = info.dy > 1.5 ? ' ↑' : info.dy < -1.5 ? ' ↓' : '';
      const d = `${Math.max(1, Math.round(info.dist))} m${climb}`;
      if (d !== lastDist && distRef.current) {
        lastDist = d;
        distRef.current.textContent = d;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [compassOn, refreshGoal]);

  useEffect(() => {
    apiRef.current?.setPlaying(playing);
    const html = document.documentElement;
    html.classList.toggle('village-playing', playing);
    if (playing) rootRef.current?.scrollIntoView({ block: 'start' });
    return () => html.classList.remove('village-playing');
  }, [playing]);

  useEffect(() => {
    void lang;
    apiRef.current?.setLabels(labelText());
  }, [lang, labelText]);

  useEffect(() => {
    if (near) setMoved(true);
  }, [near]);

  // Focus the panel when it opens; Escape closes panel or menu.
  useEffect(() => {
    if (panel) panelRef.current?.focus({ preventScroll: true });
  }, [panel]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (menu) setMenu(false);
      else if (panel) closePanel();
      else if (playing) setPlaying(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const closePanel = () => {
    setPanel(null);
    apiRef.current?.close();
  };
  const go = (id: string) => {
    setMenu(false);
    setMoved(true);
    // close the open board first, so it doesn't stay up while the camera flies to the next one
    setPanel(null);
    if (!apiRef.current?.goTo(id)) setPanel(id);
  };

  const menuEntries: { id: string; label: string }[] = [
    { id: 'about', label: t('village.about') },
    ...mapProjects.map((p) => ({ id: `project:${p.slug}`, label: p.name })),
    ...SKILL_GROUPS.map((g) => ({ id: `skills:${g.id}`, label: t(`skills.${g.id}.short`) })),
    { id: 'experience', label: t('exp.kicker') },
    { id: 'contact', label: t('contact.kicker') },
  ];
  const nameOf = (id: string) => menuEntries.find((m) => m.id === id)?.label ?? '';
  const openContact = () => {
    if (panel === 'contact') panelRef.current?.focus({ preventScroll: true });
    else go('contact');
  };
  const quest = questRef.current;
  const step = qs?.step ?? null;
  const showCard = mode === 'live' && playing && !!qs && !qs.hidden;

  return (
    <section
      ref={rootRef}
      className={`village is-${mode}${night ? ' is-night' : ''}${playing ? ' is-playing' : ''}${panel ? ' has-panel' : ''}`}
      id="village"
      aria-label={t('village.label')}
    >
      <canvas ref={canvasRef} className="village-canvas" role="img" aria-label={t('village.canvas')} />
      <div ref={overlayRef} className="village-overlay" />

      {/* Intro card: the page's heading, readable before and without the 3D */}
      <div className={`village-intro${moved || panel ? ' is-tucked' : ''}`}>
        <p className="hero-dateline">
          <span className="status-dot" aria-hidden="true" />
          <span>{t('hero.badge')}</span>
        </p>
        {greeting && <p className="village-greeting">{greeting}</p>}
        <h1 className="hero-heading">{t('hero.title')}</h1>
        <p className="hero-lead">{t('hero.lead')}</p>
        <div className="hero-actions">
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => {
              if (mode !== 'live') {
                go('about');
                return;
              }
              startSound();
              setMoved(true);
              setPlaying(true);
            }}
          >
            {t('village.start')}
          </button>
          <button className="btn btn-secondary" type="button" onClick={() => setMenu(true)}>
            {t('village.menu')}
          </button>
        </div>
        <p className="village-hint">{t(mode === 'poster' ? 'village.hintList' : 'village.hint')}</p>
      </div>

      <div className="village-tools">
        {playing && (
          <button className="village-chip" type="button" onClick={() => setPlaying(false)}>
            {t('village.exit')}
          </button>
        )}
        <button
          ref={menuBtnRef}
          className="village-chip"
          type="button"
          onClick={() => setMenu((v) => !v)}
          aria-expanded={menu}
          aria-controls="village-menu"
        >
          {t('village.menu')}
        </button>
        {mode === 'live' && !playing && qs && !qs.hidden && qs.done > 0 && (
          <button
            className="village-chip village-quest-chip"
            type="button"
            aria-label={
              qs.complete ? t('quest.chipDone') : fill(t('quest.chip'), { done: qs.done, total: qs.total })
            }
            onClick={() => (qs.complete ? openContact() : go(goal ?? pickGoal() ?? 'about'))}
          >
            <QuestFlag />
            <span aria-hidden="true">
              {qs.done}/{qs.total}
            </span>
          </button>
        )}
        {mode === 'live' && (
          <button
            className="village-chip village-time"
            type="button"
            aria-label={fill(t('time.label'), { mode: t(`time.${timeMode}`) })}
            onClick={cycleTime}
          >
            <span className="village-chip-dot" data-mode={timeMode} aria-hidden="true" />
            <span className="village-time-label">{t(`time.${timeMode}`)}</span>
          </button>
        )}
        {mode === 'live' && (
          <button
            className="village-chip village-sound"
            type="button"
            aria-pressed={soundOn}
            onClick={toggleSound}
          >
            <svg className="village-sound-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
              <path d="M3 7.5h3l4-3.5v12l-4-3.5H3z" />
              {soundOn ? (
                <path className="village-sound-waves" d="M13 7.2a4 4 0 0 1 0 5.6M15.4 5a7.2 7.2 0 0 1 0 10" />
              ) : (
                <path className="village-sound-waves" d="M13 7.5l5 5M18 7.5l-5 5" />
              )}
            </svg>
            <span className="village-sound-label">
              {soundOn ? t('village.soundOn') : t('village.soundOff')}
            </span>
          </button>
        )}
        {mode === 'live' && (
          <span className="village-zoom">
            <button
              className="village-chip"
              type="button"
              aria-label={t('village.zoomOut')}
              onClick={() => apiRef.current?.zoom(1 / 0.8)}
            >
              −
            </button>
            <button
              className="village-chip"
              type="button"
              aria-label={t('village.zoomIn')}
              onClick={() => apiRef.current?.zoom(0.8)}
            >
              +
            </button>
          </span>
        )}
        {mode === 'poster' && (
          <button className="village-chip" type="button" onClick={() => setWant3d(true)}>
            {t('rig.load3d')}
          </button>
        )}
      </div>

      {compassOn && (
        <div className="village-compass" ref={compassRef} data-show="0" aria-hidden="true">
          <span className="village-compass-ring">
            <span className="village-compass-arrow" ref={arrowRef} />
          </span>
          <span className="village-compass-dist" ref={distRef} />
        </div>
      )}

      <div className="village-toast-live" role="status">
        {toast && (
          <p key={toast} className={`village-toast${playing ? ' is-playing' : ''}`}>
            <span className="village-toast-kicker">{t('quest.ach')}</span> {t(`quest.ach.${toast}`)}
          </p>
        )}
      </div>

      {showCard &&
        qs &&
        (qs.collapsed && !qs.complete ? (
          <button
            className="village-chip village-quest-fold"
            type="button"
            aria-expanded={false}
            aria-label={`${t('quest.unfold')}: ${step ? t(`quest.step.${step.id}`) : ''} (${qs.done}/${qs.total})`}
            ref={foldRef}
            onClick={() => {
              questFocus.current = 'card';
              quest?.setCollapsed(false);
            }}
          >
            <QuestFlag />
            <span aria-hidden="true">
              {qs.done}/{qs.total}
            </span>
          </button>
        ) : (
          <section className="village-quest" aria-label={t('quest.title')} ref={cardRef}>
            {qs.complete ? (
              <>
                <div className="village-quest-head">
                  <QuestFlag />
                  <strong>{t('quest.done')}</strong>
                  <button
                    className="village-quest-x"
                    type="button"
                    aria-label={t('quest.dismiss')}
                    onClick={() => {
                      questFocus.current = 'menu';
                      quest?.setHidden(true);
                    }}
                  >
                    ×
                  </button>
                </div>
                <p className="village-quest-text">{t('quest.doneText')}</p>
                <button className="village-quest-cta" type="button" onClick={openContact}>
                  {t('quest.openContact')}
                </button>
              </>
            ) : (
              <>
                <div className="village-quest-head">
                  <QuestFlag />
                  <span className="village-quest-kicker">{t('quest.title')}</span>
                  <span className="village-quest-count">
                    {qs.done}/{qs.total}
                  </span>
                  <button
                    className="village-quest-x"
                    type="button"
                    aria-expanded={true}
                    aria-label={t('quest.fold')}
                    onClick={() => {
                      questFocus.current = 'fold';
                      quest?.setCollapsed(true);
                    }}
                  >
                    <span aria-hidden="true">–</span>
                  </button>
                </div>
                {step && (
                  <p className="village-quest-step">
                    <span className="village-sr">
                      {fill(t('quest.stepOf'), { n: qs.current + 1, total: qs.total })}:{' '}
                    </span>
                    {t(`quest.step.${step.id}`)}
                    {step.need > 1 && (
                      <span className="village-quest-sub">
                        {' '}
                        {step.have}/{step.need}
                      </span>
                    )}
                  </p>
                )}
                <ol className="village-quest-dots" aria-hidden="true">
                  {qs.steps.map((s, i) => (
                    <li key={s.id} className={s.done ? 'is-done' : i === qs.current ? 'is-now' : ''} />
                  ))}
                </ol>
                {goal && (
                  <p className="village-quest-text">
                    {fill(t('quest.next'), { name: nameOf(goal) })}
                    {hasNav && <span className="village-quest-follow"> {t('quest.follow')}</span>}
                  </p>
                )}
                <button
                  className="village-quest-skip"
                  type="button"
                  onClick={() => {
                    questFocus.current = 'menu';
                    quest?.setHidden(true);
                  }}
                >
                  {t('quest.skip')}
                </button>
              </>
            )}
          </section>
        ))}

      {mode === 'loading' && (
        <p className="village-loading" role="status">
          {t('village.loading')} {Math.round(progress * 100)}%
        </p>
      )}

      {near && !panel && mode === 'live' && (
        <button className="village-prompt" type="button" onClick={() => apiRef.current?.interact()}>
          <span>{t('village.read')}</span> <strong>{nameOf(near)}</strong>
          <kbd>E</kbd>
        </button>
      )}

      {menu && (
        <div className="village-menu" id="village-menu" role="dialog" aria-label={t('village.menu')}>
          <div className="village-menu-head">
            <strong>{t('village.menuTitle')}</strong>
            <button
              className="village-close"
              type="button"
              onClick={() => setMenu(false)}
              aria-label={t('village.close')}
            >
              ×
            </button>
          </div>
          <ul>
            {menuEntries.map((m) => (
              <li key={m.id}>
                <button type="button" onClick={() => go(m.id)}>
                  {m.label}
                </button>
              </li>
            ))}
          </ul>
          <button
            className="village-classic"
            type="button"
            onClick={() => {
              setMenu(false);
              scrollToId('works');
            }}
          >
            {t('village.classic')}
          </button>
          {mode === 'live' && qs?.hidden && (
            <button
              className="village-classic"
              type="button"
              onClick={() => {
                quest?.setHidden(false);
                setMenu(false);
              }}
            >
              {t('quest.resume')}
            </button>
          )}
        </div>
      )}

      {panel && (
        <div
          className="village-panel"
          role="dialog"
          aria-modal="false"
          aria-label={nameOf(panel)}
          tabIndex={-1}
          ref={panelRef}
        >
          <button
            className="village-close"
            type="button"
            onClick={closePanel}
            aria-label={t('village.close')}
          >
            ×
          </button>
          <PanelBody
            id={panel}
            t={t}
            loc={loc}
            openCase={openCase}
            onLeave={(target) => {
              closePanel();
              scrollToId(target);
            }}
            poster={mode === 'poster'}
          />
        </div>
      )}
    </section>
  );
}

type Loc = ReturnType<typeof useLanguage>['loc'];

function QuestFlag() {
  return (
    <svg className="village-quest-flag" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d="M5 2.5v15" />
      <path className="village-quest-flag-cloth" d="M5.6 3.5h9.2l-2.3 3.2 2.3 3.2H5.6z" />
    </svg>
  );
}

function PanelBody({
  id,
  t,
  loc,
  openCase,
  onLeave,
  poster,
}: {
  id: string;
  t: (k: string) => string;
  loc: Loc;
  openCase: (slug: string) => void;
  onLeave: (sectionId: string) => void;
  poster: boolean;
}) {
  if (id === 'about') {
    return (
      <>
        <p className="tour-kicker">{t('village.about')}</p>
        <h2 className="tour-title">{t('village.aboutTitle')}</h2>
        <p className="tour-text">{t('hero.lead')}</p>
        <dl className="tour-metrics">
          <div>
            <dd>9</dd>
            <dt>{t('hero.metric1Label')}</dt>
          </div>
          <div>
            <dd>133/152</dd>
            <dt>{t('hero.metric2Label')}</dt>
          </div>
          <div>
            <dd>7</dd>
            <dt>{t('hero.metric3Label')}</dt>
          </div>
        </dl>
        <p className="tour-text village-tip">{t('village.aboutTip')}</p>
        <div className="tour-actions">
          <button className="btn btn-primary" type="button" onClick={() => onLeave('works')}>
            {t('hero.ctaWorks')}
          </button>
          <button className="btn btn-secondary" type="button" onClick={() => onLeave('contact')}>
            {t('hero.ctaContact')}
          </button>
        </div>
      </>
    );
  }
  if (id.startsWith('project:')) {
    const p = projects.find((x) => x.slug === id.slice(8));
    return p ? <ProjectBody p={p} t={t} loc={loc} openCase={openCase} poster={poster} /> : null;
  }
  if (id.startsWith('skills:')) {
    const g = SKILL_GROUPS.find((x) => x.id === id.slice(7));
    if (!g) return null;
    return (
      <>
        {poster && (
          <div className="tour-render tour-render-pair">
            {g.models.map((m) => (
              <img
                key={m}
                src={`/models/${m}.png`}
                width={512}
                height={512}
                alt=""
                loading="lazy"
                decoding="async"
              />
            ))}
          </div>
        )}
        <p className="tour-kicker">{t('skills.kicker')}</p>
        <h2 className="tour-title">{t(`skills.${g.id}.title`)}</h2>
        <p className="tour-text">{t(`skills.${g.id}.text`)}</p>
        <ul className="tour-stack">
          {g.tags.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </>
    );
  }
  if (id === 'experience') {
    return (
      <>
        <p className="tour-kicker">{t('exp.kicker')}</p>
        <h2 className="tour-title">{t('exp.title')}</h2>
        <ol className="village-timeline">
          {ROLES.map((r) => (
            <li key={r}>
              <strong>{t(`exp.${r}.title`)}</strong>
              <span>
                {t(`exp.${r}.org`)} · {t(`exp.${r}.date`)}
              </span>
              <p>{t(`exp.${r}.desc`)}</p>
            </li>
          ))}
        </ol>
        <div className="tour-actions">
          <button className="btn btn-secondary" type="button" onClick={() => onLeave('experience')}>
            {t('village.fullExperience')}
          </button>
        </div>
      </>
    );
  }
  if (id === 'contact') {
    return (
      <>
        <p className="tour-kicker">{t('contact.kicker')}</p>
        <h2 className="tour-title">{t('contact.title')}</h2>
        <p className="tour-text">{t('contact.lead')}</p>
        <p className="tour-text">
          <a href={`mailto:${site.email}`}>{site.email}</a>
        </p>
        <ul className="tour-stack">
          {site.socials.map((s) => (
            <li key={s.label}>
              <a href={s.href} target="_blank" rel="noopener noreferrer">
                {s.label} <span aria-hidden="true">↗</span>
              </a>
            </li>
          ))}
        </ul>
        <div className="tour-actions">
          <button className="btn btn-primary" type="button" onClick={() => onLeave('contact')}>
            {t('village.writeMessage')}
          </button>
        </div>
      </>
    );
  }
  return null;
}

function ProjectBody({
  p,
  t,
  loc,
  openCase,
  poster,
}: {
  p: Project;
  t: (k: string) => string;
  loc: Loc;
  openCase: (slug: string) => void;
  poster: boolean;
}) {
  return (
    <>
      {poster && (
        <div className="tour-render">
          <img
            src={`/models/${p.slug}.png`}
            width={512}
            height={512}
            alt=""
            loading="lazy"
            decoding="async"
          />
        </div>
      )}
      <div className="tour-meta">
        {p.status && (
          <span className={`status-badge status-badge-${p.status}`}>
            <span className="status-badge-dot" aria-hidden="true" />
            {t(`status.${p.status}`) || p.status}
          </span>
        )}
        <span className="tour-year">{p.year}</span>
      </div>
      <h2 className="tour-title">{p.name}</h2>
      <p className="tour-role">{loc(p.role)}</p>
      <p className="tour-text">{loc(p.summary)}</p>
      {p.metrics && p.metrics.length > 0 && (
        <dl className="tour-metrics">
          {p.metrics.slice(0, 3).map((m) => (
            <div key={m.value}>
              <dd>{m.value}</dd>
              <dt>{loc(m.label)}</dt>
            </div>
          ))}
        </dl>
      )}
      <ul className="tour-stack" aria-label={`${p.name} stack`}>
        {p.stack.slice(0, 6).map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
      <div className="tour-actions">
        <button className="btn btn-primary" type="button" onClick={() => openCase(p.slug)}>
          {p.caseStudy === false ? t('works.overview') : t('works.caseStudy')}
        </button>
        {p.url && (
          <a className="btn btn-secondary" href={p.url} target="_blank" rel="noopener noreferrer">
            {t('works.openLive')} <span aria-hidden="true">↗</span>
          </a>
        )}
      </div>
    </>
  );
}
