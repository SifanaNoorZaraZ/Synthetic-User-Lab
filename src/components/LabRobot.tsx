import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

import {
  createLabRobotRig,
  detectSoftwareGl,
  MOOD_COLORS,
  type RobotMood,
} from './intro/robotBuilder.ts';

export type { RobotMood };

interface LabRobotProps {
  mood?: RobotMood;
  caption?: string;
  size?: 'compact' | 'showcase' | 'hero';
  wave?: boolean;
  isHovered?: boolean;
  className?: string;
}

function RobotSvgFallback({ mood, wave = false }: { mood: RobotMood; wave?: boolean }) {
  const palette = MOOD_COLORS[mood];
  const eyeColor = `#${palette.eyeHex.toString(16).padStart(6, '0')}`;
  return (
    <div
      className={`w-full h-full flex items-center justify-center ${
        wave ? '' : 'bg-[#f3ebe0]/70 rounded-xl border border-[#dfd2c0]'
      }`}
    >
      <svg
        viewBox="0 0 220 200"
        className={wave ? 'w-64 h-64 sm:w-72 sm:h-72' : 'w-36 h-36'}
        role="img"
        aria-label="Synthetic User Lab 3D robot assistant"
      >
        <ellipse cx="110" cy="172" rx="46" ry="8" fill="#d8c7b0" opacity="0.5" />
        <line x1="110" y1="30" x2="110" y2="50" stroke="#b08749" strokeWidth="3.2" strokeLinecap="round" />
        <circle cx="110" cy="26" r="5.5" fill={eyeColor} stroke="#b08749" strokeWidth="2" />
        <rect x="64" y="50" width="92" height="58" rx="22" fill="#fffdf9" stroke="#cbb9a3" strokeWidth="2" />
        <rect x="74" y="62" width="72" height="32" rx="14" fill="#261a13" />
        <ellipse className={wave ? 'welcome-svg-blink' : undefined} cx="95" cy="78" rx="7" ry={mood === 'warning' ? 5 : 7} fill={eyeColor} />
        <ellipse className={wave ? 'welcome-svg-blink' : undefined} cx="125" cy="78" rx="7" ry={mood === 'warning' ? 5 : 7} fill={eyeColor} />
        <rect x="55" y="70" width="9" height="18" rx="4" fill="#b08749" />
        <rect x="156" y="70" width="9" height="18" rx="4" fill="#b08749" />
        {/* Left arm */}
        <rect x="50" y="118" width="16" height="32" rx="8" fill="#e6d7c4" stroke="#cbb9a3" strokeWidth="1.8" />
        {/* Right arm (waving in welcome mode) */}
        {wave ? (
          <g className="welcome-svg-wave" style={{ transformOrigin: '154px 124px' }}>
            <rect x="154" y="92" width="15" height="34" rx="7.5" fill="#e6d7c4" stroke="#cbb9a3" strokeWidth="1.8" transform="rotate(28 154 124)" />
            <circle cx="176" cy="92" r="9" fill="#fbf5ec" stroke="#b08749" strokeWidth="2" />
            <line x1="168" y1="100" x2="178" y2="106" stroke="#6e3029" strokeWidth="2" strokeLinecap="round" />
          </g>
        ) : (
          <rect x="154" y="118" width="16" height="32" rx="8" fill="#e6d7c4" stroke="#cbb9a3" strokeWidth="1.8" />
        )}
        <rect x="76" y="114" width="68" height="38" rx="16" fill="#f3ebe0" stroke="#cbb9a3" strokeWidth="2" />
        <circle cx="110" cy="133" r="9" fill="#b08749" opacity="0.72" stroke="#6e3029" strokeWidth="1.8" />
      </svg>
    </div>
  );
}

export const LabRobot: React.FC<LabRobotProps> = ({
  mood = 'idle',
  caption,
  size = 'showcase',
  wave = false,
  isHovered = false,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const moodRef = useRef<RobotMood>(mood);
  const waveRef = useRef<boolean>(wave);
  const hoveredRef = useRef<boolean>(isHovered);
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    moodRef.current = mood;
  }, [mood]);

  useEffect(() => {
    waveRef.current = wave;
  }, [wave]);

  useEffect(() => {
    hoveredRef.current = isHovered;
  }, [isHovered]);

  useEffect(() => {
    const mount = containerRef.current;
    if (!mount) return;

    const isHero = size === 'hero';
    const probeCanvas = document.createElement('canvas');
    const hasGl = Boolean(probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl'));
    if (!hasGl) {
      setWebglFailed(true);
      return;
    }

    const isSoftwareGl = detectSoftwareGl();
    const width = Math.max(180, mount.clientWidth || (size === 'compact' ? 210 : isHero ? 420 : 280));
    const height = Math.max(160, mount.clientHeight || (size === 'compact' ? 190 : isHero ? 380 : 260));

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = isHero ? 1.12 : 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    mount.innerHTML = '';
    mount.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglFailed(true);
    };
    const handleContextRestored = () => {
      setWebglFailed(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored, false);

    const scene = new THREE.Scene();
    const aspect = width / height;
    const camera = new THREE.PerspectiveCamera(isHero ? 32 : 34, aspect, 0.1, 50);
    const computeCameraZ = (asp: number) => {
      if (!isHero) return 4.9;
      return asp < 1.05 ? Math.min(7.2, 5.5 / Math.max(0.74, asp)) : 5.55;
    };
    camera.position.set(0, isHero ? 1.28 : 1.35, computeCameraZ(aspect));
    camera.lookAt(0, isHero ? 1.08 : 1.05, 0);

    // Procedural studio environment map for crisp metallic gold/ceramic reflections
    let envTexture: THREE.Texture | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTexture;
      pmrem.dispose();
    } catch {
      // Proceed gracefully with direct lights
    }

    // Warm/cool studio 3-point lighting rig
    const hemi = new THREE.HemisphereLight(0xfff7ec, 0x7b6457, isHero ? 1.22 : 1.15);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffe9c7, isHero ? 2.35 : 2.2);
    key.position.set(3.2, 4.5, 3.8);
    scene.add(key);

    const rim = new THREE.DirectionalLight(isHero ? 0xe5d1be : 0xd9cceb, isHero ? 1.35 : 1.25);
    rim.position.set(-3.4, 2.4, -2.5);
    scene.add(rim);

    // Subtle warm burgundy under-fill light in hero welcome mode
    if (isHero) {
      const burgundyFill = new THREE.DirectionalLight(0xa35a53, 0.42);
      burgundyFill.position.set(0.4, -1.6, 2.4);
      scene.add(burgundyFill);
    }

    // Shared procedural 3D robot character rig
    const rig = createLabRobotRig({
      isHero,
      includeHands: isHero || wave,
      initialMood: moodRef.current,
      useWarmEyes: isHero,
      burgundyShadowTint: isHero,
    });
    const {
      robot,
      head,
      eyeGroup,
      leftArm,
      rightArm,
      rightHandPivot,
      shadowPlane,
      eyeMat,
      chestRingMat,
    } = rig;
    scene.add(shadowPlane);
    scene.add(robot);

    const onPointerMove = (e: PointerEvent) => {
      const rect = mount.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ny = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
      pointerRef.current.x = THREE.MathUtils.clamp(nx, -1, 1);
      pointerRef.current.y = THREE.MathUtils.clamp(ny, -1, 1);
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    let resizeRafId = 0;
    let lastW = 0;
    let lastH = 0;
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const nw = Math.max(160, Math.round(entry.contentRect.width));
      const nh = Math.max(150, Math.round(entry.contentRect.height));
      if (nw === lastW && nh === lastH) return;
      if (resizeRafId) window.cancelAnimationFrame(resizeRafId);
      resizeRafId = window.requestAnimationFrame(() => {
        resizeRafId = 0;
        if (disposed) return;
        lastW = nw;
        lastH = nh;
        const newAspect = nw / nh;
        camera.aspect = newAspect;
        camera.position.z = computeCameraZ(newAspect);
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
      });
    });
    resizeObserver.observe(mount);

    const targetColor = new THREE.Color();
    const accentColor = new THREE.Color();
    const heroEyeHex = 0xebd197;
    const startMs = performance.now();
    let lastMs = startMs;
    let frameId = 0;
    let disposed = false;

    const motionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    let prefersReduced = Boolean(motionQuery?.matches);
    const onMotionChange = (ev: MediaQueryListEvent) => {
      prefersReduced = ev.matches;
    };
    motionQuery?.addEventListener?.('change', onMotionChange);

    // Randomized natural blinking state (occasional double-blink for lifelike charm)
    let nextBlinkAt = 1.6 + Math.random() * 2.2;
    let blinkTimer = -1;
    let pendingDoubleBlink = false;
    let wavePhase = 0;

    // Pre-pose waving arm smoothly on mount when wave is enabled so frame 1 already greets cleanly
    if (waveRef.current) {
      rightArm.position.set(0.7, 0.94, 0.04);
      rightArm.rotation.z = 2.34;
      rightArm.rotation.x = -0.22;
      rightHandPivot.rotation.z = 0;
    }

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 8);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 90);
          }
        };
        frameId = window.setTimeout(poll, 8);
      } else {
        frameId = window.setTimeout(cb, 100);
      }
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastMs) / 1000);
      const t = (now - startMs) / 1000;
      lastMs = now;

      const currentMood = moodRef.current;
      const isWaving = waveRef.current;
      const hoverBoost = hoveredRef.current ? 1 : 0;
      const palette = MOOD_COLORS[currentMood];

      // In hero welcome mode, use warm champagne-gold eyes that gently brighten on hover
      targetColor.setHex(isHero && currentMood === 'idle' ? heroEyeHex : palette.eyeHex);
      accentColor.setHex(palette.accentHex);
      eyeMat.color.lerp(targetColor, Math.min(1, dt * 4));
      eyeMat.emissive.lerp(targetColor, Math.min(1, dt * 4));
      const targetEyeGlow = isHero ? (hoveredRef.current ? 1.52 : 1.18) : 1.15;
      eyeMat.emissiveIntensity = THREE.MathUtils.damp(eyeMat.emissiveIntensity, targetEyeGlow, 5, dt);
      chestRingMat.color.lerp(accentColor, Math.min(1, dt * 4));
      chestRingMat.emissive.lerp(accentColor, Math.min(1, dt * 4));
      chestRingMat.emissiveIntensity = THREE.MathUtils.damp(
        chestRingMat.emissiveIntensity,
        hoveredRef.current && isHero ? 0.62 : 0.35,
        5,
        dt,
      );

      const amp = prefersReduced ? 0 : 1;
      const floatSpeed = currentMood === 'acting' ? 2.5 : currentMood === 'thinking' ? 1.9 : 1.25;
      const bob = Math.sin(t * floatSpeed) * (isHero ? 0.065 : 0.08) * amp;
      const hoverLift = isHero ? hoverBoost * 0.065 : 0;
      robot.position.y = THREE.MathUtils.damp(robot.position.y, bob + hoverLift, 6, dt);
      const targetScale = isHero && hoveredRef.current ? 1.035 : 1;
      const nextScale = THREE.MathUtils.damp(robot.scale.x, targetScale, 6, dt);
      robot.scale.setScalar(nextScale);
      const shadowScale = 1 - robot.position.y * 0.55;
      shadowPlane.scale.set(shadowScale, shadowScale, 1);

      // Gentle friendly head tracking & welcoming tilt
      const targetYaw =
        (isHero ? pointerRef.current.x * 0.22 : pointerRef.current.x * 0.28) +
        Math.sin(t * 0.62) * (isHero ? 0.075 : 0.08) * amp;
      const targetPitch =
        pointerRef.current.y * (isHero ? 0.1 : 0.14) +
        (currentMood === 'thinking' ? -0.06 : isHero ? -0.02 : 0);
      const targetHeadRoll =
        (isWaving ? -0.055 : 0) +
        Math.sin(t * 0.85) * (currentMood === 'thinking' ? 0.08 : 0.028) * amp;
      head.rotation.y = THREE.MathUtils.damp(head.rotation.y, targetYaw, 4, dt);
      head.rotation.x = THREE.MathUtils.damp(head.rotation.x, targetPitch, 4, dt);
      head.rotation.z = THREE.MathUtils.damp(head.rotation.z, targetHeadRoll, 4, dt);

      // Natural randomized eye blinking (with occasional quick double-blink)
      let blinkTarget = currentMood === 'warning' ? 0.72 : 1;
      if (!prefersReduced) {
        if (blinkTimer < 0 && t >= nextBlinkAt) {
          blinkTimer = 0;
          pendingDoubleBlink = Math.random() < 0.22;
        }
        if (blinkTimer >= 0) {
          blinkTimer += dt;
          const closeDur = 0.08;
          const holdDur = 0.035;
          const openDur = 0.125;
          const total = closeDur + holdDur + openDur;
          if (blinkTimer < closeDur) {
            const p = blinkTimer / closeDur;
            blinkTarget = THREE.MathUtils.lerp(1, 0.08, p * p);
          } else if (blinkTimer < closeDur + holdDur) {
            blinkTarget = 0.08;
          } else if (blinkTimer < total) {
            const p = (blinkTimer - closeDur - holdDur) / openDur;
            blinkTarget = THREE.MathUtils.lerp(0.08, 1, 1 - Math.pow(1 - p, 2));
          } else {
            blinkTimer = -1;
            if (pendingDoubleBlink) {
              pendingDoubleBlink = false;
              nextBlinkAt = t + 0.18;
            } else {
              nextBlinkAt = t + 2.4 + Math.random() * 3.4;
            }
          }
        }
      }
      eyeGroup.scale.y = THREE.MathUtils.damp(eyeGroup.scale.y, blinkTarget, 24, dt);
      eyeGroup.position.x = THREE.MathUtils.damp(eyeGroup.position.x, pointerRef.current.x * 0.055, 6, dt);

      // Left arm gentle floating idle
      leftArm.position.y = 0.88 + Math.sin(t * floatSpeed + 0.8) * 0.04 * amp;
      leftArm.rotation.z = THREE.MathUtils.damp(
        leftArm.rotation.z,
        Math.sin(t * 0.9) * 0.04 * amp,
        5,
        dt,
      );

      // Right arm: continuous friendly greeting wave when wave=true
      if (isWaving) {
        const waveSpeed = hoveredRef.current ? 4.8 : 3.8;
        if (!prefersReduced) {
          wavePhase += dt * waveSpeed;
        }
        const waveOsc = prefersReduced ? 0 : Math.sin(wavePhase);
        const wristLag = prefersReduced ? 0 : Math.sin(wavePhase - 0.65);
        rightArm.position.x = THREE.MathUtils.damp(rightArm.position.x, 0.7, 6, dt);
        rightArm.position.y = THREE.MathUtils.damp(
          rightArm.position.y,
          0.94 + Math.sin(t * floatSpeed + 1.5) * 0.03 * amp,
          6,
          dt,
        );
        rightArm.position.z = THREE.MathUtils.damp(rightArm.position.z, 0.04, 6, dt);
        // Rotated outward (+X) and upward (+Y) beside the visor for a warm greeting wave
        const targetWaveZ = 2.34 + waveOsc * 0.24;
        rightArm.rotation.z = THREE.MathUtils.damp(rightArm.rotation.z, targetWaveZ, 10, dt);
        rightArm.rotation.x = THREE.MathUtils.damp(rightArm.rotation.x, -0.22, 6, dt);
        rightHandPivot.rotation.z = THREE.MathUtils.damp(rightHandPivot.rotation.z, wristLag * 0.28, 12, dt);
      } else {
        rightArm.position.x = THREE.MathUtils.damp(rightArm.position.x, 0.68, 5, dt);
        rightArm.position.y = 0.88 + Math.sin(t * floatSpeed + 1.6) * 0.045 * amp;
        rightArm.position.z = THREE.MathUtils.damp(rightArm.position.z, 0, 5, dt);
        rightArm.rotation.z = THREE.MathUtils.damp(rightArm.rotation.z, 0, 5, dt);
        rightArm.rotation.x = THREE.MathUtils.damp(
          rightArm.rotation.x,
          currentMood === 'acting' ? -0.35 : 0,
          5,
          dt,
        );
        rightHandPivot.rotation.z = THREE.MathUtils.damp(rightHandPivot.rotation.z, 0, 8, dt);
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) afterDraw(tick);
      else frameId = window.requestAnimationFrame(tick);
    };

    tick();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.cancelAnimationFrame(resizeRafId);
      window.clearTimeout(frameId);
      window.removeEventListener('pointermove', onPointerMove);
      motionQuery?.removeEventListener?.('change', onMotionChange);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      rig.dispose();
      envTexture?.dispose();
      renderer.dispose();
    };
  }, [size, wave]);

  const heightClass =
    size === 'compact'
      ? 'h-[190px]'
      : size === 'hero'
        ? 'h-[300px] sm:h-[360px] md:h-[400px]'
        : 'h-[260px]';

  return (
    <div className={`relative flex flex-col items-center min-w-0 ${className}`}>
      <div ref={containerRef} className={`w-full min-w-0 overflow-hidden ${heightClass}`}>
        {webglFailed && <RobotSvgFallback mood={mood} wave={wave} />}
      </div>
      {caption && (
        <p className="mt-1 text-xs text-[#6f5646] text-center">
          <span className="font-medium text-[#3b281e]">{MOOD_COLORS[mood].label}</span>
          <span aria-hidden="true"> · </span>
          <span>{caption}</span>
        </p>
      )}
    </div>
  );
};
