import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  createLabRobotRig,
  detectSoftwareGl,
  MOOD_COLORS,
  type RobotMood,
} from './robotBuilder.ts';

export type GuideGesture =
  | 'wave'
  | 'presentLeft'
  | 'presentRight'
  | 'inspect'
  | 'thinking'
  | 'nod';

export interface GuideTargetState {
  /** Mood color palette */
  mood: RobotMood;
  /** Active character gesture */
  gesture: GuideGesture;
  /** Horizontal offset in normalized stage coordinates [-1, 1] */
  x: number;
  /** Vertical offset in stage coordinates */
  y: number;
  /** Uniform scale multiplier */
  scale: number;
  /** Head/body turn toward copy in radians */
  turnY: number;
  /** Visibility factor [0, 1] (dims smoothly during Scene 2 dark hand connection) */
  opacity: number;
  /** Whether pointer/title is hovered (Scene 1 / Scene 4) */
  hovered: boolean;
  /** Entry animation progress [0, 1] for Scene 1 cinematic arrival */
  entryProgress: number;
}

interface IntroRobotGuideProps {
  targetRef: React.MutableRefObject<GuideTargetState>;
  className?: string;
}

function GuideSvgFallback() {
  return (
    <div className="w-full h-full flex items-center justify-center">
      <svg viewBox="0 0 220 200" className="w-60 h-60" role="img" aria-label="Synthetic User Lab 3D robot guide">
        <ellipse cx="110" cy="172" rx="46" ry="8" fill="#d8c7b0" opacity="0.5" />
        <line x1="110" y1="30" x2="110" y2="50" stroke="#b08749" strokeWidth="3.2" strokeLinecap="round" />
        <circle cx="110" cy="26" r="5.5" fill="#ebd197" stroke="#b08749" strokeWidth="2" />
        <rect x="64" y="50" width="92" height="58" rx="22" fill="#fffdf9" stroke="#cbb9a3" strokeWidth="2" />
        <rect x="74" y="62" width="72" height="32" rx="14" fill="#261a13" />
        <ellipse className="welcome-svg-blink" cx="95" cy="78" rx="7" ry="7" fill="#ebd197" />
        <ellipse className="welcome-svg-blink" cx="125" cy="78" rx="7" ry="7" fill="#ebd197" />
        <rect x="55" y="70" width="9" height="18" rx="4" fill="#b08749" />
        <rect x="156" y="70" width="9" height="18" rx="4" fill="#b08749" />
        <rect x="50" y="118" width="16" height="32" rx="8" fill="#e6d7c4" stroke="#cbb9a3" strokeWidth="1.8" />
        <g className="welcome-svg-wave" style={{ transformOrigin: '154px 124px' }}>
          <rect x="154" y="92" width="15" height="34" rx="7.5" fill="#e6d7c4" stroke="#cbb9a3" strokeWidth="1.8" transform="rotate(28 154 124)" />
          <circle cx="176" cy="92" r="9" fill="#fbf5ec" stroke="#b08749" strokeWidth="2" />
        </g>
        <rect x="76" y="114" width="68" height="38" rx="16" fill="#f3ebe0" stroke="#cbb9a3" strokeWidth="2" />
        <circle cx="110" cy="133" r="9" fill="#b08749" opacity="0.72" stroke="#6e3029" strokeWidth="1.8" />
      </svg>
    </div>
  );
}

/**
 * Persistent single-context WebGL stage that glides our exact existing LabRobot mascot
 * across Scene 1, Scene 3 (all 6 storytelling chapters), and Scene 4 without tearing down WebGL.
 */
export const IntroRobotGuide: React.FC<IntroRobotGuideProps> = ({ targetRef, className = '' }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    const mount = containerRef.current;
    if (!mount) return;

    const probeCanvas = document.createElement('canvas');
    const hasGl = Boolean(probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl'));
    if (!hasGl) {
      setWebglFailed(true);
      return;
    }

    const isSoftwareGl = detectSoftwareGl();
    const width = Math.max(200, mount.clientWidth || 440);
    const height = Math.max(200, mount.clientHeight || 420);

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
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    mount.innerHTML = '';
    mount.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglFailed(true);
    };
    const handleContextRestored = () => setWebglFailed(false);
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored, false);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 50);
    const computeCameraZ = (asp: number) =>
      asp < 1.0 ? Math.min(7.2, 5.55 / Math.max(0.76, asp)) : 5.65;
    camera.position.set(0, 1.28, computeCameraZ(width / height));
    camera.lookAt(0, 1.06, 0);

    let envTexture: THREE.Texture | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTexture;
      pmrem.dispose();
    } catch {
      // Proceed gracefully with direct studio lights
    }

    const hemi = new THREE.HemisphereLight(0xfff7ec, 0x7b6457, 1.22);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffe9c7, 2.35);
    key.position.set(3.2, 4.5, 3.8);
    scene.add(key);

    const rim = new THREE.DirectionalLight(0xe5d1be, 1.35);
    rim.position.set(-3.4, 2.4, -2.5);
    scene.add(rim);

    const burgundyFill = new THREE.DirectionalLight(0xa35a53, 0.42);
    burgundyFill.position.set(0.4, -1.6, 2.4);
    scene.add(burgundyFill);

    const rig = createLabRobotRig({
      isHero: true,
      includeHands: true,
      initialMood: targetRef.current.mood,
      useWarmEyes: true,
      burgundyShadowTint: true,
    });
    const {
      robot,
      head,
      eyeGroup,
      leftArm,
      rightArm,
      leftHandPivot,
      rightHandPivot,
      shadowPlane,
      eyeMat,
      chestRingMat,
    } = rig;
    scene.add(shadowPlane);
    scene.add(robot);

    // Pre-pose waving arm so frame 1 enters cleanly greeting
    rightArm.position.set(0.7, 0.94, 0.04);
    rightArm.rotation.z = 2.34;
    rightArm.rotation.x = -0.22;

    const onPointerMove = (e: PointerEvent) => {
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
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
      const nh = Math.max(160, Math.round(entry.contentRect.height));
      if (nw === lastW && nh === lastH) return;
      if (resizeRafId) window.cancelAnimationFrame(resizeRafId);
      resizeRafId = window.requestAnimationFrame(() => {
        resizeRafId = 0;
        if (disposed) return;
        lastW = nw;
        lastH = nh;
        const asp = nw / nh;
        camera.aspect = asp;
        camera.position.z = computeCameraZ(asp);
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
      });
    });
    resizeObserver.observe(mount);

    const motionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    let prefersReduced = Boolean(motionQuery?.matches);
    const onMotionChange = (ev: MediaQueryListEvent) => {
      prefersReduced = ev.matches;
    };
    motionQuery?.addEventListener?.('change', onMotionChange);

    const targetColor = new THREE.Color();
    const accentColor = new THREE.Color();
    const heroEyeHex = 0xebd197;
    const startMs = performance.now();
    let lastMs = startMs;
    let nextBlinkAt = 1.4 + Math.random() * 2.2;
    let blinkTimer = -1;
    let pendingDoubleBlink = false;
    let wavePhase = 0;
    let frameId = 0;
    let disposed = false;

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
            frameId = window.setTimeout(cb, 88);
          }
        };
        frameId = window.setTimeout(poll, 8);
      } else {
        frameId = window.setTimeout(cb, 96);
      }
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastMs) / 1000);
      const t = (now - startMs) / 1000;
      lastMs = now;

      const state = targetRef.current;
      const amp = prefersReduced ? 0 : 1;
      const moodPalette = MOOD_COLORS[state.mood];

      // Smooth eye & chest glow transitions
      targetColor.setHex(state.mood === 'idle' ? heroEyeHex : moodPalette.eyeHex);
      accentColor.setHex(moodPalette.accentHex);
      eyeMat.color.lerp(targetColor, Math.min(1, dt * 4));
      eyeMat.emissive.lerp(targetColor, Math.min(1, dt * 4));
      eyeMat.emissiveIntensity = THREE.MathUtils.damp(
        eyeMat.emissiveIntensity,
        state.hovered ? 1.56 : state.gesture === 'inspect' ? 1.42 : 1.18,
        5,
        dt,
      );
      chestRingMat.color.lerp(accentColor, Math.min(1, dt * 4));
      chestRingMat.emissive.lerp(accentColor, Math.min(1, dt * 4));
      chestRingMat.emissiveIntensity = THREE.MathUtils.damp(
        chestRingMat.emissiveIntensity,
        state.hovered ? 0.65 : 0.36,
        5,
        dt,
      );

      // Buoyant float + hover lift + subtle arrival bounce
      const floatSpeed = state.gesture === 'inspect' ? 2.1 : 1.25;
      const bob = Math.sin(t * floatSpeed) * 0.065 * amp;
      const hoverLift = state.hovered ? 0.065 : 0;
      const entryOffset = (1 - state.entryProgress) * -0.85 * amp;
      robot.position.y = THREE.MathUtils.damp(robot.position.y, bob + hoverLift + entryOffset, 5.5, dt);

      const targetBodyScale = (state.hovered ? 1.038 : 1.0) * (0.86 + state.entryProgress * 0.14);
      const nextScale = THREE.MathUtils.damp(robot.scale.x, targetBodyScale, 6, dt);
      robot.scale.setScalar(nextScale);

      // Body turn toward active storytelling content
      robot.rotation.y = THREE.MathUtils.damp(robot.rotation.y, state.turnY, 4.2, dt);

      const shadowScale = Math.max(0.55, 1 - (robot.position.y - entryOffset * 0.5) * 0.45);
      shadowPlane.scale.set(shadowScale, shadowScale, 1);

      // Friendly head tracking, tilts, and nods per storytelling chapter
      let gesturePitch = -0.02;
      let gestureRoll = 0;
      let gestureYaw = 0;
      if (state.gesture === 'wave') {
        gestureRoll = -0.06 + Math.sin(t * 0.85) * 0.032 * amp;
        gestureYaw = Math.sin(t * 0.65) * 0.08 * amp;
      } else if (state.gesture === 'presentLeft') {
        gestureYaw = -0.18 + Math.sin(t * 0.7) * 0.06 * amp;
        gestureRoll = 0.055;
      } else if (state.gesture === 'presentRight') {
        gestureYaw = 0.18 + Math.sin(t * 0.7) * 0.06 * amp;
        gestureRoll = -0.055;
      } else if (state.gesture === 'thinking') {
        gesturePitch = -0.06;
        gestureRoll = 0.11 + Math.sin(t * 0.9) * 0.035 * amp;
        gestureYaw = -0.1 + Math.sin(t * 0.55) * 0.05 * amp;
      } else if (state.gesture === 'inspect') {
        gesturePitch = 0.06 + Math.sin(t * 1.6) * 0.03 * amp;
        gestureYaw = Math.sin(t * 1.1) * 0.18 * amp;
        gestureRoll = -0.03;
      } else if (state.gesture === 'nod') {
        gesturePitch = 0.05 + Math.sin(t * 2.3) * 0.08 * amp;
        gestureRoll = -0.03;
      }

      head.rotation.y = THREE.MathUtils.damp(
        head.rotation.y,
        pointerRef.current.x * 0.2 + gestureYaw,
        4.2,
        dt,
      );
      head.rotation.x = THREE.MathUtils.damp(
        head.rotation.x,
        pointerRef.current.y * 0.09 + gesturePitch,
        4.2,
        dt,
      );
      head.rotation.z = THREE.MathUtils.damp(head.rotation.z, gestureRoll, 4.2, dt);

      // Randomized natural eye blinking (with occasional quick double-blink)
      let blinkTarget = 1;
      if (!prefersReduced) {
        if (blinkTimer < 0 && t >= nextBlinkAt) {
          blinkTimer = 0;
          pendingDoubleBlink = Math.random() < 0.24;
        }
        if (blinkTimer >= 0) {
          blinkTimer += dt;
          const closeDur = 0.08;
          const holdDur = 0.035;
          const openDur = 0.125;
          const total = closeDur + holdDur + openDur;
          if (blinkTimer < closeDur) {
            blinkTarget = THREE.MathUtils.lerp(1, 0.08, Math.pow(blinkTimer / closeDur, 2));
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
              nextBlinkAt = t + 2.2 + Math.random() * 3.2;
            }
          }
        }
      }
      eyeGroup.scale.y = THREE.MathUtils.damp(eyeGroup.scale.y, blinkTarget, 24, dt);
      eyeGroup.position.x = THREE.MathUtils.damp(
        eyeGroup.position.x,
        pointerRef.current.x * 0.055,
        6,
        dt,
      );

      // Expressive arms choreography per gesture
      if (state.gesture === 'wave') {
        const speed = state.hovered ? 4.8 : 3.9;
        if (!prefersReduced) wavePhase += dt * speed;
        const osc = prefersReduced ? 0 : Math.sin(wavePhase);
        const lag = prefersReduced ? 0 : Math.sin(wavePhase - 0.65);

        rightArm.position.set(
          THREE.MathUtils.damp(rightArm.position.x, 0.7, 6, dt),
          THREE.MathUtils.damp(rightArm.position.y, 0.94 + Math.sin(t * floatSpeed + 1.4) * 0.03 * amp, 6, dt),
          THREE.MathUtils.damp(rightArm.position.z, 0.04, 6, dt),
        );
        rightArm.rotation.z = THREE.MathUtils.damp(rightArm.rotation.z, 2.34 + osc * 0.25, 10, dt);
        rightArm.rotation.x = THREE.MathUtils.damp(rightArm.rotation.x, -0.22, 6, dt);
        rightHandPivot.rotation.z = THREE.MathUtils.damp(rightHandPivot.rotation.z, lag * 0.28, 12, dt);

        leftArm.position.y = 0.88 + Math.sin(t * floatSpeed + 0.8) * 0.04 * amp;
        leftArm.rotation.z = THREE.MathUtils.damp(leftArm.rotation.z, Math.sin(t * 0.9) * 0.04 * amp, 5, dt);
        leftArm.rotation.x = THREE.MathUtils.damp(leftArm.rotation.x, 0, 5, dt);
        leftHandPivot.rotation.z = THREE.MathUtils.damp(leftHandPivot.rotation.z, 0, 8, dt);
      } else if (state.gesture === 'presentLeft') {
        leftArm.position.y = THREE.MathUtils.damp(leftArm.position.y, 0.91 + Math.sin(t * 1.4) * 0.03 * amp, 5, dt);
        leftArm.rotation.z = THREE.MathUtils.damp(leftArm.rotation.z, -1.05 + Math.sin(t * 1.2) * 0.06 * amp, 5, dt);
        leftArm.rotation.x = THREE.MathUtils.damp(leftArm.rotation.x, -0.45, 5, dt);
        leftHandPivot.rotation.z = THREE.MathUtils.damp(leftHandPivot.rotation.z, -0.18, 6, dt);

        rightArm.position.y = 0.88 + Math.sin(t * floatSpeed + 1.2) * 0.04 * amp;
        rightArm.rotation.z = THREE.MathUtils.damp(rightArm.rotation.z, 0.08, 5, dt);
        rightArm.rotation.x = THREE.MathUtils.damp(rightArm.rotation.x, 0, 5, dt);
        rightHandPivot.rotation.z = THREE.MathUtils.damp(rightHandPivot.rotation.z, 0, 6, dt);
      } else if (state.gesture === 'presentRight') {
        rightArm.position.y = THREE.MathUtils.damp(rightArm.position.y, 0.91 + Math.sin(t * 1.4) * 0.03 * amp, 5, dt);
        rightArm.rotation.z = THREE.MathUtils.damp(rightArm.rotation.z, 1.08 + Math.sin(t * 1.2) * 0.06 * amp, 5, dt);
        rightArm.rotation.x = THREE.MathUtils.damp(rightArm.rotation.x, -0.45, 5, dt);
        rightHandPivot.rotation.z = THREE.MathUtils.damp(rightHandPivot.rotation.z, 0.18, 6, dt);

        leftArm.position.y = 0.88 + Math.sin(t * floatSpeed + 0.8) * 0.04 * amp;
        leftArm.rotation.z = THREE.MathUtils.damp(leftArm.rotation.z, -0.08, 5, dt);
        leftArm.rotation.x = THREE.MathUtils.damp(leftArm.rotation.x, 0, 5, dt);
        leftHandPivot.rotation.z = THREE.MathUtils.damp(leftHandPivot.rotation.z, 0, 6, dt);
      } else if (state.gesture === 'inspect') {
        rightArm.position.y = THREE.MathUtils.damp(rightArm.position.y, 0.92, 5, dt);
        rightArm.rotation.z = THREE.MathUtils.damp(rightArm.rotation.z, 0.72 + Math.sin(t * 1.8) * 0.08 * amp, 6, dt);
        rightArm.rotation.x = THREE.MathUtils.damp(rightArm.rotation.x, -0.68, 6, dt);

        leftArm.position.y = THREE.MathUtils.damp(leftArm.position.y, 0.9 + Math.sin(t * 1.5) * 0.03 * amp, 5, dt);
        leftArm.rotation.z = THREE.MathUtils.damp(leftArm.rotation.z, -0.22, 5, dt);
        leftArm.rotation.x = THREE.MathUtils.damp(leftArm.rotation.x, -0.35, 5, dt);
      } else if (state.gesture === 'thinking') {
        rightArm.position.y = THREE.MathUtils.damp(rightArm.position.y, 0.96, 5, dt);
        rightArm.rotation.z = THREE.MathUtils.damp(rightArm.rotation.z, 1.48, 5, dt);
        rightArm.rotation.x = THREE.MathUtils.damp(rightArm.rotation.x, -0.78, 5, dt);
        rightHandPivot.rotation.z = THREE.MathUtils.damp(rightHandPivot.rotation.z, -0.25, 6, dt);

        leftArm.position.y = 0.88 + Math.sin(t * 1.2) * 0.03 * amp;
        leftArm.rotation.z = THREE.MathUtils.damp(leftArm.rotation.z, -0.05, 5, dt);
        leftArm.rotation.x = THREE.MathUtils.damp(leftArm.rotation.x, -0.1, 5, dt);
      } else {
        // Warm affirming nod pose
        rightArm.position.y = 0.9 + Math.sin(t * 1.6) * 0.04 * amp;
        rightArm.rotation.z = THREE.MathUtils.damp(rightArm.rotation.z, 0.36, 5, dt);
        rightArm.rotation.x = THREE.MathUtils.damp(rightArm.rotation.x, -0.28, 5, dt);
        leftArm.position.y = 0.9 + Math.sin(t * 1.6 + 0.6) * 0.04 * amp;
        leftArm.rotation.z = THREE.MathUtils.damp(leftArm.rotation.z, -0.36, 5, dt);
        leftArm.rotation.x = THREE.MathUtils.damp(leftArm.rotation.x, -0.28, 5, dt);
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
  }, [targetRef]);

  return (
    <div ref={containerRef} className={`w-full h-full ${className}`}>
      {webglFailed && <GuideSvgFallback />}
    </div>
  );
};
