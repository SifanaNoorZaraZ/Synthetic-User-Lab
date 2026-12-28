import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowDown } from 'lucide-react';
import { IntroRobotGuide, type GuideGesture, type GuideTargetState } from './IntroRobotGuide.tsx';
import { HumanHandScene } from './HumanHandScene.tsx';
import { CinematicParticles } from './CinematicParticles.tsx';
import {
  ConditionsVisual,
  HeuristicsVisual,
  PersonasEditorialVisual,
  PlatformSchematicVisual,
  ResultsSheetsVisual,
  WatchExploreVisual,
} from './StorySectionsVisuals.tsx';
import type { RobotMood } from './robotBuilder.ts';

interface IntroExperienceProps {
  onEnter: () => void;
}

const EASE = [0.16, 1, 0.3, 1] as const;

type SceneKey = 'scene1' | 'scene2' | 'ch1' | 'ch2' | 'ch3' | 'ch4' | 'ch5' | 'ch6' | 'scene4';

const STORY_NAV = [
  { id: 'story-ch1', label: 'Platform' },
  { id: 'story-ch2', label: 'Personas' },
  { id: 'story-ch3', label: 'Conditions' },
  { id: 'story-ch4', label: 'Explore' },
  { id: 'story-ch5', label: 'Heuristics' },
  { id: 'story-ch6', label: 'Results' },
] as const;

const SCENE_POSE_MAP: Record<
  SceneKey,
  { mood: RobotMood; gesture: GuideGesture; xDesktop: string; yDesktop: string; scaleDesktop: number; turnY: number; opacity: number }
> = {
  scene1: {
    mood: 'idle',
    gesture: 'wave',
    xDesktop: '0vw',
    yDesktop: '-10vh',
    scaleDesktop: 1.0,
    turnY: 0,
    opacity: 1,
  },
  scene2: {
    mood: 'idle',
    gesture: 'wave',
    xDesktop: '0vw',
    yDesktop: '0vh',
    scaleDesktop: 0.72,
    turnY: 0,
    opacity: 0,
  },
  ch1: {
    mood: 'idle',
    gesture: 'presentLeft',
    xDesktop: '25vw',
    yDesktop: '0vh',
    scaleDesktop: 0.88,
    turnY: -0.26,
    opacity: 1,
  },
  ch2: {
    mood: 'thinking',
    gesture: 'presentRight',
    xDesktop: '-25vw',
    yDesktop: '1vh',
    scaleDesktop: 0.88,
    turnY: 0.26,
    opacity: 1,
  },
  ch3: {
    mood: 'idle',
    gesture: 'presentLeft',
    xDesktop: '25vw',
    yDesktop: '0vh',
    scaleDesktop: 0.88,
    turnY: -0.24,
    opacity: 1,
  },
  ch4: {
    mood: 'acting',
    gesture: 'inspect',
    xDesktop: '-25vw',
    yDesktop: '1vh',
    scaleDesktop: 0.9,
    turnY: 0.3,
    opacity: 1,
  },
  ch5: {
    mood: 'thinking',
    gesture: 'thinking',
    xDesktop: '25vw',
    yDesktop: '0vh',
    scaleDesktop: 0.88,
    turnY: -0.28,
    opacity: 1,
  },
  ch6: {
    mood: 'complete',
    gesture: 'nod',
    xDesktop: '-25vw',
    yDesktop: '1vh',
    scaleDesktop: 0.88,
    turnY: 0.22,
    opacity: 1,
  },
  scene4: {
    mood: 'idle',
    gesture: 'wave',
    xDesktop: '0vw',
    yDesktop: '-12vh',
    scaleDesktop: 1.0,
    turnY: 0,
    opacity: 1,
  },
};

export const IntroExperience: React.FC<IntroExperienceProps> = ({ onEnter }) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scene2Ref = useRef<HTMLElement | null>(null);
  const scene4Ref = useRef<HTMLElement | null>(null);

  const [activeScene, setActiveScene] = useState<SceneKey>('scene1');
  const [mountHands, setMountHands] = useState(false);
  const [connectionLabel, setConnectionLabel] = useState<'approach' | 'connected'>('approach');
  const [isDarkHeader, setIsDarkHeader] = useState(false);
  const [personaHoverMood, setPersonaHoverMood] = useState<RobotMood | null>(null);
  const [ctaHovered, setCtaHovered] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );

  // Refs shared directly with 60fps Three.js loops (zero React rerender churn)
  const handProgressRef = useRef<number>(0);
  const darkProgressRef = useRef<number>(0);
  const robotTargetRef = useRef<GuideTargetState>({
    mood: 'idle',
    gesture: 'wave',
    x: 0,
    y: 0,
    scale: 1,
    turnY: 0,
    opacity: 1,
    hovered: false,
    entryProgress: 0,
  });

  // Track responsive breakpoint for robot choreography
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);

  // Cinematic arrival glide for Scene 1 robot entry
  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      robotTargetRef.current.entryProgress = 1;
      return;
    }
    const start = performance.now();
    const duration = 1250;
    let rafId = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      // Smooth ease-out cubic
      robotTargetRef.current.entryProgress = 1 - Math.pow(1 - p, 3);
      if (p < 1) rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  // Sync robot mood, gesture, and hover state without remounting WebGL
  useEffect(() => {
    const pose = SCENE_POSE_MAP[activeScene];
    robotTargetRef.current.mood =
      activeScene === 'ch2' && personaHoverMood ? personaHoverMood : pose.mood;
    robotTargetRef.current.gesture = pose.gesture;
    robotTargetRef.current.turnY = isDesktop ? pose.turnY : 0;
    robotTargetRef.current.opacity = pose.opacity;
    robotTargetRef.current.hovered =
      (activeScene === 'scene1' || activeScene === 'scene4') && ctaHovered;
  }, [activeScene, personaHoverMood, ctaHovered, isDesktop]);

  // Continuous scroll choreography for Scene 2 hand connection + dark cinema transition + Scene 3 chapter tracking
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const sectionIds: Array<{ id: string; key: SceneKey }> = [
      { id: 'intro-scene1', key: 'scene1' },
      { id: 'intro-scene2', key: 'scene2' },
      { id: 'story-ch1', key: 'ch1' },
      { id: 'story-ch2', key: 'ch2' },
      { id: 'story-ch3', key: 'ch3' },
      { id: 'story-ch4', key: 'ch4' },
      { id: 'story-ch5', key: 'ch5' },
      { id: 'story-ch6', key: 'ch6' },
      { id: 'intro-scene4', key: 'scene4' },
    ];

    let rafId = 0;
    const updateScroll = () => {
      rafId = 0;
      const vh = window.innerHeight || 800;
      const midY = vh * 0.48;

      // Measure Scene 2 scroll runway for exact hand-approach & particle burst
      const s2 = scene2Ref.current;
      if (s2) {
        const rect = s2.getBoundingClientRect();
        const runway = Math.max(1, rect.height - vh);
        const rawP = -rect.top / runway;
        const clamped = Math.max(0, Math.min(1, rawP));
        handProgressRef.current = clamped;

        // Mount Three.js hand scene when within 1 viewport margin (keeps GPU light)
        const nearScene2 = rect.top < vh * 1.1 && rect.bottom > -vh * 0.8;
        setMountHands((prev) => (prev === nearScene2 ? prev : nearScene2));

        // Dark backdrop intensity curve (smooth fade in entering Scene 2, out into Scene 3)
        const fadeIn = Math.max(0, Math.min(1, (vh * 0.85 - rect.top) / (vh * 0.72)));
        const fadeOut = Math.max(0, Math.min(1, (rect.bottom - vh * 0.15) / (vh * 0.65)));
        const darkAmt = Math.min(fadeIn, fadeOut);
        darkProgressRef.current = darkAmt;
        setIsDarkHeader((prev) => (prev === (darkAmt > 0.45) ? prev : darkAmt > 0.45));

        const isConnected = clamped >= 0.52;
        setConnectionLabel((prev) =>
          prev === (isConnected ? 'connected' : 'approach')
            ? prev
            : isConnected
              ? 'connected'
              : 'approach',
        );
      }

      // Determine active scene/chapter
      let nextScene: SceneKey = 'scene1';
      for (const item of sectionIds) {
        const node = document.getElementById(item.id);
        if (!node) continue;
        const r = node.getBoundingClientRect();
        if (r.top <= midY && r.bottom >= midY * 0.35) {
          nextScene = item.key;
        }
      }
      // Guarantee Scene 4 triggers near bottom
      const s4 = scene4Ref.current;
      if (s4 && s4.getBoundingClientRect().top <= vh * 0.62) {
        nextScene = 'scene4';
      }
      setActiveScene((prev) => (prev === nextScene ? prev : nextScene));
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updateScroll);
    };

    updateScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  const scrollToSection = useCallback((id: string) => {
    const node = document.getElementById(id);
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleCompleteConnect = useCallback(() => {
    const s2 = scene2Ref.current;
    const container = scrollContainerRef.current;
    if (!s2 || !container) return;
    const targetTop = s2.offsetTop + Math.max(0, (s2.offsetHeight - window.innerHeight) * 0.64);
    container.scrollTo({ top: targetTop, behavior: 'smooth' });
  }, []);

  const handleEnterDashboard = useCallback(() => {
    if (exiting) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      onEnter();
      return;
    }
    setExiting(true);
    window.setTimeout(() => {
      onEnter();
    }, 760);
  }, [exiting, onEnter]);

  const activePose = SCENE_POSE_MAP[activeScene];
  const isHeroCentered = activeScene === 'scene1' || activeScene === 'scene4';
  const showRobotStage = activeScene !== 'scene2';
  const isStoryActive = activeScene.startsWith('ch');

  // On desktop, robot glides left/right between storytelling chapters.
  // On mobile, robot shines in Scene 1 and Scene 4 without covering reading copy.
  const robotVisible = isDesktop ? showRobotStage : isHeroCentered;

  return (
    <div
      className="relative h-[100dvh] w-full overflow-hidden select-none"
      style={{
        background:
          'radial-gradient(ellipse 80% 70% at 50% 42%, #fffdf9 0%, #f5ede2 52%, #e8dac7 100%)',
      }}
    >
      {/* Floating ambient particles + exit dissolve burst */}
      <CinematicParticles bursting={exiting} darkProgressRef={darkProgressRef} />

      {/* Discreet minimal skip control (top-right only, adapts to dark Scene 2) */}
      <button
        type="button"
        onClick={handleEnterDashboard}
        className={`fixed top-5 right-6 z-40 text-xs tracking-wide whitespace-nowrap shrink-0 px-3 py-2 rounded-lg transition-colors duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#b08749]/70 ${
          isDarkHeader
            ? 'text-[#e9dccb]/85 hover:text-[#fffdf9]'
            : 'text-[#6f5646] hover:text-[#261a13]'
        }`}
      >
        Skip intro
      </button>

      {/* Quiet right-edge storytelling chapter rail (desktop Scene 3 only) */}
      <nav
        aria-label="Story chapters"
        className={`hidden lg:flex fixed right-6 top-1/2 -translate-y-1/2 z-30 flex-col items-end gap-3 transition-opacity duration-500 ${
          isStoryActive ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        {STORY_NAV.map((item, idx) => {
          const chKey = `ch${idx + 1}` as SceneKey;
          const active = activeScene === chKey;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => scrollToSection(item.id)}
              className="group flex items-center gap-2.5 text-right focus:outline-none focus-visible:ring-2 focus-visible:ring-[#b08749]/70 rounded px-1 py-0.5"
            >
              <span
                className={`text-[11px] tracking-wide transition-all duration-300 ${
                  active
                    ? 'text-[#261a13] font-medium opacity-100'
                    : 'text-[#7d6554] opacity-0 group-hover:opacity-100'
                }`}
              >
                {item.label}
              </span>
              <span
                className={`block transition-all duration-300 rounded-full ${
                  active
                    ? 'w-5 h-[2px] bg-[#6e3029]'
                    : 'w-2 h-[2px] bg-[#cbb9a3] group-hover:bg-[#b08749] group-hover:w-3.5'
                }`}
              />
            </button>
          );
        })}
      </nav>

      {/* Persistent Single-Context 3D Robot Guide Stage (zero WebGL churn across Scenes 1, 3, and 4) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-20 flex items-center justify-center transition-opacity duration-700"
        style={{
          opacity: robotVisible && !exiting ? 1 : 0,
        }}
      >
        <div
          className="relative transition-transform duration-[950ms] ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform"
          style={{
            width: isDesktop ? '430px' : 'min(320px, 82vw)',
            height: isDesktop ? '400px' : 'min(290px, 38dvh)',
            transform: isDesktop
              ? `translate3d(${activePose.xDesktop}, ${activePose.yDesktop}, 0) scale(${activePose.scaleDesktop})`
              : `translate3d(0, ${activeScene === 'scene1' ? '-10dvh' : '-11dvh'}, 0) scale(0.95)`,
          }}
        >
          {/* Subtle warm champagne halo behind the robot */}
          <div
            className="absolute inset-0 -m-10 rounded-full transition-opacity duration-500"
            style={{
              background:
                'radial-gradient(circle, rgba(194,152,88,0.22) 0%, rgba(110,48,41,0.06) 46%, rgba(250,246,240,0) 74%)',
              opacity: ctaHovered ? 1 : 0.72,
            }}
          />
          <IntroRobotGuide targetRef={robotTargetRef} className="relative z-10" />
        </div>
      </div>

      {/* Main vertically scrolling brand film container */}
      <div
        ref={scrollContainerRef}
        className="relative z-10 h-[100dvh] w-full overflow-y-auto overflow-x-hidden scroll-smooth"
      >
        {/* ══════════════════════════════════════════════════════════════
            SCENE 1 — MEET OUR ROBOT
        ══════════════════════════════════════════════════════════════ */}
        <section
          id="intro-scene1"
          aria-label="Meet Synthetic User Lab"
          className="relative min-h-[100dvh] w-full flex flex-col items-center justify-end pb-14 sm:pb-16 pt-12 px-6"
        >
          <motion.div
            initial={{ opacity: 0, y: 26 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 1.05, delay: 0.45, ease: EASE }}
            className="relative z-30 flex flex-col items-center text-center max-w-5xl mt-auto"
          >
            <button
              type="button"
              onClick={() => scrollToSection('intro-scene2')}
              onMouseEnter={() => setCtaHovered(true)}
              onMouseLeave={() => setCtaHovered(false)}
              onFocus={() => setCtaHovered(true)}
              onBlur={() => setCtaHovered(false)}
              className="group cursor-pointer bg-transparent border-0 px-3 py-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#b08749]/70 rounded-xl"
            >
              <h1
                className="intro-title-reveal welcome-title-glow font-display font-semibold text-[#261a13] tracking-[0.06em] leading-none sm:whitespace-nowrap"
                style={{ fontSize: 'clamp(2.25rem, 5vw, 4.15rem)' }}
              >
                SYNTHETIC USER LAB
              </h1>
              <span
                aria-hidden="true"
                className="block mx-auto mt-4 h-[1px] transition-all duration-500"
                style={{
                  width: ctaHovered ? '82%' : '54%',
                  background:
                    'linear-gradient(90deg, rgba(176,135,73,0) 0%, rgba(176,135,73,0.82) 38%, rgba(110,48,41,0.72) 50%, rgba(176,135,73,0.82) 62%, rgba(176,135,73,0) 100%)',
                }}
              />
            </button>

            <motion.p
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.9, delay: 0.85, ease: EASE }}
              className="mt-4 text-sm sm:text-[15px] tracking-[0.14em] text-[#6f5646]"
            >
              AI &amp; ML Engineering Research Platform
            </motion.p>

            <motion.button
              type="button"
              onClick={() => scrollToSection('intro-scene2')}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.9, delay: 1.25 }}
              className="mt-9 inline-flex flex-col items-center gap-2 text-xs tracking-wide text-[#7d6554] hover:text-[#261a13] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#b08749]/70 rounded-lg px-3 py-1"
            >
              <span>Scroll to begin</span>
              <motion.span
                aria-hidden="true"
                animate={{ y: [0, 5, 0] }}
                transition={{ duration: 2.1, repeat: Infinity, ease: 'easeInOut' }}
              >
                <ArrowDown className="w-4 h-4 text-[#b08749]" />
              </motion.span>
            </motion.button>
          </motion.div>
        </section>

        {/* ══════════════════════════════════════════════════════════════
            SCENE 2 — HUMAN × AI CONNECTION (Dark Cinematic Scroll Runway)
        ══════════════════════════════════════════════════════════════ */}
        <section
          ref={scene2Ref}
          id="intro-scene2"
          aria-label="Human and AI connection"
          className="relative w-full min-h-[205vh] sm:min-h-[225vh]"
          style={{
            background:
              'linear-gradient(180deg, #e8dac7 0%, #3b281e 9%, #140c08 20%, #0b0705 78%, #1e130e 89%, #e8dac7 96%, #f3ebe0 100%)',
          }}
        >
          <div className="sticky top-0 h-[100dvh] w-full flex flex-col items-center justify-center overflow-hidden">
            {/* Soft dark studio champagne/burgundy atmosphere */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(ellipse 68% 54% at 50% 50%, rgba(194,152,88,0.12) 0%, rgba(110,48,41,0.08) 42%, rgba(11,7,5,0) 72%)',
              }}
            />

            {/* Top quiet scene caption */}
            <div className="absolute top-12 sm:top-16 inset-x-0 z-20 flex flex-col items-center text-center px-6">
              <p className="text-xs tracking-[0.22em] text-[#d8c7b0]/75">
                Scene II
              </p>
              <h2
                className="mt-2 font-display font-medium text-[#f8efe3] tracking-wide"
                style={{ fontSize: 'clamp(1.75rem, 3.6vw, 2.75rem)' }}
              >
                Human × AI Connection
              </h2>
            </div>

            {/* 3D Animated Human Hand (Left) + Robot Hand (Right) */}
            <div className="relative z-10 w-full h-[68dvh] sm:h-[76dvh]">
              {mountHands && <HumanHandScene progressRef={handProgressRef} />}
            </div>

            {/* Bottom evolving caption + click-to-connect cue */}
            <div className="absolute bottom-12 sm:bottom-16 inset-x-0 z-20 flex flex-col items-center text-center px-6">
              <AnimatePresence mode="wait">
                {connectionLabel === 'approach' ? (
                  <motion.div
                    key="approach"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.45, ease: EASE }}
                    className="flex flex-col items-center gap-3"
                  >
                    <p className="text-sm sm:text-base text-[#e9dccb]/90 max-w-md leading-relaxed">
                      Human intuition reaches toward autonomous precision.
                    </p>
                    <button
                      type="button"
                      onClick={handleCompleteConnect}
                      className="text-xs tracking-[0.14em] text-[#e6c88a] hover:text-[#fff5dd] transition-colors border-b border-[#b08749]/60 pb-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e6c88a]/70 rounded"
                    >
                      Bring fingertips together
                    </button>
                  </motion.div>
                ) : (
                  <motion.div
                    key="connected"
                    initial={{ opacity: 0, y: 10, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.55, ease: EASE }}
                    className="flex flex-col items-center gap-2"
                  >
                    <p className="font-display text-2xl sm:text-3xl text-[#f5e3be] tracking-wide">
                      Connected in shared understanding.
                    </p>
                    <p className="text-xs tracking-[0.16em] text-[#d8c7b0]/75">
                      Continue scrolling to follow the guide
                    </p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </section>

        {/* ══════════════════════════════════════════════════════════════
            SCENE 3 — ROBOT-LED STORYTELLING (6 Warm Editorial Chapters)
        ══════════════════════════════════════════════════════════════ */}
        <div
          className="relative w-full"
          style={{
            background:
              'linear-gradient(180deg, #f3ebe0 0%, #faf6f0 18%, #f5ede2 52%, #faf6f0 84%, #f2e8dc 100%)',
          }}
        >
          {/* Chapter 1 — Text Left / Robot Right */}
          <section
            id="story-ch1"
            className="min-h-[82vh] md:min-h-[88vh] w-full max-w-[1280px] mx-auto px-6 sm:px-10 lg:px-16 py-20 flex items-center"
          >
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.35 }}
              transition={{ duration: 0.85, ease: EASE }}
              className="w-full lg:w-[50%]"
            >
              <p className="font-mono text-xs tabular-nums tracking-[0.18em] text-[#6e3029]">
                01. Introduction
              </p>
              <h2
                className="mt-3 font-display font-semibold text-[#261a13] leading-[1.08]"
                style={{ fontSize: 'clamp(2.1rem, 4vw, 3.25rem)' }}
              >
                What Is Synthetic User Lab?
              </h2>
              <p className="mt-5 text-base sm:text-[17px] text-[#4a3528] leading-[1.68] max-w-[52ch]">
                An AI-powered platform for autonomous usability testing and heuristic
                evaluation — observing real websites through structured, repeatable
                research sessions.
              </p>
              <PlatformSchematicVisual />
            </motion.div>
          </section>

          <div className="max-w-[1160px] mx-auto h-[1px] bg-[#dfd1be]/75" />

          {/* Chapter 2 — Robot Left / Text Right */}
          <section
            id="story-ch2"
            className="min-h-[84vh] md:min-h-[90vh] w-full max-w-[1280px] mx-auto px-6 sm:px-10 lg:px-16 py-20 flex items-center justify-end"
            onMouseLeave={() => setPersonaHoverMood(null)}
          >
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.85, ease: EASE }}
              className="w-full lg:w-[50%]"
            >
              <p className="font-mono text-xs tabular-nums tracking-[0.18em] text-[#6e3029]">
                02. Research Subjects
              </p>
              <h2
                className="mt-3 font-display font-semibold text-[#261a13] leading-[1.08]"
                style={{ fontSize: 'clamp(2.1rem, 4vw, 3.25rem)' }}
              >
                Meet the Personas
              </h2>
              <p className="mt-4 text-base text-[#4a3528] leading-[1.65] max-w-[50ch]">
                Four distinct human perspectives reveal friction points that a single
                idealized journey would overlook.
              </p>
              <PersonasEditorialVisual onHoverPersona={(m) => setPersonaHoverMood(m)} />
            </motion.div>
          </section>

          <div className="max-w-[1160px] mx-auto h-[1px] bg-[#dfd1be]/75" />

          {/* Chapter 3 — Text Left / Robot Right */}
          <section
            id="story-ch3"
            className="min-h-[82vh] md:min-h-[88vh] w-full max-w-[1280px] mx-auto px-6 sm:px-10 lg:px-16 py-20 flex items-center"
          >
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.35 }}
              transition={{ duration: 0.85, ease: EASE }}
              className="w-full lg:w-[50%]"
            >
              <p className="font-mono text-xs tabular-nums tracking-[0.18em] text-[#6e3029]">
                03. Study Design
              </p>
              <h2
                className="mt-3 font-display font-semibold text-[#261a13] leading-[1.08]"
                style={{ fontSize: 'clamp(2.1rem, 4vw, 3.25rem)' }}
              >
                Three Experimental Conditions
              </h2>
              <p className="mt-4 text-base text-[#4a3528] leading-[1.65] max-w-[52ch]">
                Compare outcomes cleanly across progressive levels of human realism.
              </p>
              <ConditionsVisual />
            </motion.div>
          </section>

          <div className="max-w-[1160px] mx-auto h-[1px] bg-[#dfd1be]/75" />

          {/* Chapter 4 — Robot Left / Text Right */}
          <section
            id="story-ch4"
            className="min-h-[82vh] md:min-h-[88vh] w-full max-w-[1280px] mx-auto px-6 sm:px-10 lg:px-16 py-20 flex items-center justify-end"
          >
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.35 }}
              transition={{ duration: 0.85, ease: EASE }}
              className="w-full lg:w-[50%]"
            >
              <p className="font-mono text-xs tabular-nums tracking-[0.18em] text-[#6e3029]">
                04. Live Execution
              </p>
              <h2
                className="mt-3 font-display font-semibold text-[#261a13] leading-[1.08]"
                style={{ fontSize: 'clamp(2.1rem, 4vw, 3.25rem)' }}
              >
                Watch AI Explore
              </h2>
              <p className="mt-4 text-base text-[#4a3528] leading-[1.65] max-w-[52ch]">
                Real browser automation navigates live pages, clicks controls, captures
                screenshots, and documents every step of task execution.
              </p>
              <WatchExploreVisual />
            </motion.div>
          </section>

          <div className="max-w-[1160px] mx-auto h-[1px] bg-[#dfd1be]/75" />

          {/* Chapter 5 — Text Left / Robot Right */}
          <section
            id="story-ch5"
            className="min-h-[82vh] md:min-h-[88vh] w-full max-w-[1280px] mx-auto px-6 sm:px-10 lg:px-16 py-20 flex items-center"
          >
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.35 }}
              transition={{ duration: 0.85, ease: EASE }}
              className="w-full lg:w-[50%]"
            >
              <p className="font-mono text-xs tabular-nums tracking-[0.18em] text-[#6e3029]">
                05. Evaluation
              </p>
              <h2
                className="mt-3 font-display font-semibold text-[#261a13] leading-[1.08]"
                style={{ fontSize: 'clamp(2.1rem, 4vw, 3.25rem)' }}
              >
                Discover Usability Issues
              </h2>
              <p className="mt-4 text-base text-[#4a3528] leading-[1.65] max-w-[52ch]">
                Every session is reviewed against Nielsen&apos;s usability heuristics to
                surface detected defects and structured evaluation scores.
              </p>
              <HeuristicsVisual />
            </motion.div>
          </section>

          <div className="max-w-[1160px] mx-auto h-[1px] bg-[#dfd1be]/75" />

          {/* Chapter 6 — Robot Left / Text Right */}
          <section
            id="story-ch6"
            className="min-h-[82vh] md:min-h-[88vh] w-full max-w-[1280px] mx-auto px-6 sm:px-10 lg:px-16 py-20 flex items-center justify-end"
          >
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.35 }}
              transition={{ duration: 0.85, ease: EASE }}
              className="w-full lg:w-[50%]"
            >
              <p className="font-mono text-xs tabular-nums tracking-[0.18em] text-[#6e3029]">
                06. Research Archive
              </p>
              <h2
                className="mt-3 font-display font-semibold text-[#261a13] leading-[1.08]"
                style={{ fontSize: 'clamp(2.1rem, 4vw, 3.25rem)' }}
              >
                Explore the Results
              </h2>
              <p className="mt-4 text-base text-[#4a3528] leading-[1.65] max-w-[52ch]">
                Inspect saved experiment reports, session history, side-by-side condition
                comparisons, and longitudinal analytics whenever you return.
              </p>
              <ResultsSheetsVisual />
            </motion.div>
          </section>
        </div>

        {/* ══════════════════════════════════════════════════════════════
            SCENE 4 — ENTER THE LAB
        ══════════════════════════════════════════════════════════════ */}
        <section
          ref={scene4Ref}
          id="intro-scene4"
          aria-label="Enter Synthetic User Lab"
          className="relative min-h-[100dvh] w-full flex flex-col items-center justify-end pb-16 sm:pb-20 pt-14 px-6"
          style={{
            background:
              'radial-gradient(ellipse 74% 64% at 50% 44%, #fffdf9 0%, #f5ede2 52%, #e8dac7 100%)',
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.45 }}
            transition={{ duration: 0.9, ease: EASE }}
            className="relative z-30 flex flex-col items-center text-center mt-auto"
          >
            <h2
              className="font-display font-semibold text-[#261a13] tracking-tight leading-none"
              style={{ fontSize: 'clamp(2.35rem, 5vw, 3.9rem)' }}
            >
              Ready to explore?
            </h2>

            <span
              aria-hidden="true"
              className="block mt-4 h-[1px] w-24"
              style={{
                background:
                  'linear-gradient(90deg, rgba(176,135,73,0) 0%, rgba(176,135,73,0.8) 50%, rgba(176,135,73,0) 100%)',
              }}
            />

            <button
              type="button"
              onClick={handleEnterDashboard}
              onMouseEnter={() => setCtaHovered(true)}
              onMouseLeave={() => setCtaHovered(false)}
              onFocus={() => setCtaHovered(true)}
              onBlur={() => setCtaHovered(false)}
              className="mt-8 relative px-10 py-4 rounded-xl bg-[#261a13] text-[#faf6f0] border border-[#b08749]/75 text-sm font-medium tracking-[0.18em] whitespace-nowrap cursor-pointer shadow-[0_18px_40px_-18px_rgba(38,26,19,0.55)] transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-0.5 hover:bg-[#3a271c] hover:border-[#e6c88a] active:scale-[0.985] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#b08749] focus-visible:ring-offset-4 focus-visible:ring-offset-[#f5ede2]"
            >
              LET&apos;S EXPLORE
            </button>
          </motion.div>
        </section>
      </div>

      {/* Smooth champagne-to-cream dissolve overlay when entering the dashboard */}
      <AnimatePresence>
        {exiting && (
          <motion.div
            key="exit-dissolve"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.72, ease: EASE }}
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-50"
            style={{
              background:
                'radial-gradient(circle at 50% 50%, #fffdf9 0%, #f5ede2 45%, #faf6f0 100%)',
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
};
