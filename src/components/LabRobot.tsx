import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type RobotMood = 'idle' | 'thinking' | 'acting' | 'complete' | 'warning';

interface LabRobotProps {
  mood?: RobotMood;
  caption?: string;
  size?: 'compact' | 'showcase';
  className?: string;
}

const MOOD_COLORS: Record<RobotMood, { eyeHex: number; accentHex: number; label: string }> = {
  idle: { eyeHex: 0xcab8dc, accentHex: 0xb08749, label: 'Ready' },
  thinking: { eyeHex: 0xe6c88a, accentHex: 0xd4a95e, label: 'Evaluating' },
  acting: { eyeHex: 0xb8a3d1, accentHex: 0xc9a059, label: 'Inspecting' },
  complete: { eyeHex: 0xebd7aa, accentHex: 0xb08749, label: 'Recorded' },
  warning: { eyeHex: 0xd9968d, accentHex: 0x9c554c, label: 'Attention' },
};

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function RobotSvgFallback({ mood }: { mood: RobotMood }) {
  const palette = MOOD_COLORS[mood];
  const eyeColor = `#${palette.eyeHex.toString(16).padStart(6, '0')}`;
  return (
    <div className="w-full h-full flex items-center justify-center bg-[#f3ebe0]/70 rounded-xl border border-[#dfd2c0]">
      <svg viewBox="0 0 180 180" className="w-36 h-36" role="img" aria-label="Laboratory robot assistant">
        <ellipse cx="90" cy="154" rx="40" ry="7" fill="#d8c7b0" opacity="0.55" />
        <line x1="90" y1="30" x2="90" y2="48" stroke="#b08749" strokeWidth="3" strokeLinecap="round" />
        <circle cx="90" cy="26" r="5" fill={eyeColor} stroke="#b08749" strokeWidth="2" />
        <rect x="44" y="48" width="92" height="58" rx="22" fill="#fffdf9" stroke="#cbb9a3" strokeWidth="2" />
        <rect x="54" y="60" width="72" height="32" rx="14" fill="#261a13" />
        <ellipse cx="75" cy="76" rx="7" ry={mood === 'warning' ? 5 : 7} fill={eyeColor} />
        <ellipse cx="105" cy="76" rx="7" ry={mood === 'warning' ? 5 : 7} fill={eyeColor} />
        <rect x="35" y="68" width="9" height="18" rx="4" fill="#b08749" />
        <rect x="136" y="68" width="9" height="18" rx="4" fill="#b08749" />
        <rect x="56" y="112" width="68" height="34" rx="14" fill="#f3ebe0" stroke="#cbb9a3" strokeWidth="2" />
        <rect x="76" y="124" width="28" height="8" rx="4" fill="#b08749" opacity="0.65" />
      </svg>
    </div>
  );
}

export const LabRobot: React.FC<LabRobotProps> = ({
  mood = 'idle',
  caption,
  size = 'showcase',
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const moodRef = useRef<RobotMood>(mood);
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    moodRef.current = mood;
  }, [mood]);

  useEffect(() => {
    const mount = containerRef.current;
    if (!mount) return;

    // Respect WebGL availability upfront
    const probeCanvas = document.createElement('canvas');
    const hasGl = Boolean(probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl'));
    if (!hasGl) {
      setWebglFailed(true);
      return;
    }

    const isSoftwareGl = detectSoftwareGl();
    const width = Math.max(180, mount.clientWidth || (size === 'compact' ? 210 : 280));
    const height = Math.max(160, mount.clientHeight || (size === 'compact' ? 190 : 260));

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
    renderer.toneMappingExposure = 1.08;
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
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 50);
    camera.position.set(0, 1.35, 4.9);
    camera.lookAt(0, 1.05, 0);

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
    const hemi = new THREE.HemisphereLight(0xfff7ec, 0x7b6457, 1.15);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffe9c7, 2.2);
    key.position.set(3.2, 4.5, 3.8);
    scene.add(key);

    const rim = new THREE.DirectionalLight(0xd9cceb, 1.25);
    rim.position.set(-3.4, 2.4, -2.5);
    scene.add(rim);

    // PBR Materials matching espresso / champagne / lilac laboratory palette
    const ceramicMat = new THREE.MeshPhysicalMaterial({
      color: 0xfbf5ec,
      roughness: 0.24,
      metalness: 0.05,
      clearcoat: 0.65,
      clearcoatRoughness: 0.22,
    });
    const warmShellMat = new THREE.MeshStandardMaterial({
      color: 0xe6d7c4,
      roughness: 0.42,
      metalness: 0.14,
    });
    const espressoGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x221610,
      roughness: 0.08,
      metalness: 0.15,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    });
    const brushedGoldMat = new THREE.MeshStandardMaterial({
      color: 0xc29858,
      roughness: 0.28,
      metalness: 0.88,
    });
    const eyeMat = new THREE.MeshStandardMaterial({
      color: MOOD_COLORS[moodRef.current].eyeHex,
      emissive: MOOD_COLORS[moodRef.current].eyeHex,
      emissiveIntensity: 1.15,
      roughness: 0.18,
      metalness: 0.1,
    });
    const chestRingMat = new THREE.MeshStandardMaterial({
      color: MOOD_COLORS[moodRef.current].accentHex,
      emissive: MOOD_COLORS[moodRef.current].accentHex,
      emissiveIntensity: 0.35,
      roughness: 0.3,
      metalness: 0.8,
    });

    // Ground contact shadow plane
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sCtx = shadowCanvas.getContext('2d');
    if (sCtx) {
      const grad = sCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
      grad.addColorStop(0, 'rgba(38, 26, 19, 0.28)');
      grad.addColorStop(0.6, 'rgba(38, 26, 19, 0.08)');
      grad.addColorStop(1, 'rgba(38, 26, 19, 0)');
      sCtx.fillStyle = grad;
      sCtx.fillRect(0, 0, 128, 128);
    }
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    shadowTex.colorSpace = THREE.SRGBColorSpace;
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(2.1, 2.1),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -0.18;
    scene.add(shadowPlane);

    // Composite multi-part robot hierarchy
    const robot = new THREE.Group();
    scene.add(robot);

    // Torso (primary silhouette)
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.46, 0.42, 12, 24), ceramicMat);
    torso.position.y = 0.68;
    robot.add(torso);

    // Champagne waist trim ring
    const waistRing = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.045, 12, 32), brushedGoldMat);
    waistRing.rotation.x = Math.PI / 2;
    waistRing.position.y = 0.56;
    robot.add(waistRing);

    // Lower hover thruster cone
    const thruster = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.12, 0.2, 20), warmShellMat);
    thruster.position.y = 0.22;
    robot.add(thruster);

    // Chest emblem ring
    const chestBezel = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.02, 10, 24), brushedGoldMat);
    chestBezel.position.set(0, 0.78, 0.45);
    robot.add(chestBezel);

    const chestCore = new THREE.Mesh(new THREE.CircleGeometry(0.11, 24), chestRingMat);
    chestCore.position.set(0, 0.78, 0.455);
    robot.add(chestCore);

    // Articulated floating arms
    const leftArm = new THREE.Group();
    leftArm.position.set(-0.68, 0.72, 0);
    const leftArmMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.28, 8, 16), warmShellMat);
    leftArmMesh.rotation.z = 0.18;
    leftArm.add(leftArmMesh);
    const leftCuff = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.022, 8, 20), brushedGoldMat);
    leftCuff.rotation.x = Math.PI / 2;
    leftCuff.position.y = -0.1;
    leftArm.add(leftCuff);
    robot.add(leftArm);

    const rightArm = new THREE.Group();
    rightArm.position.set(0.68, 0.72, 0);
    const rightArmMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.28, 8, 16), warmShellMat);
    rightArmMesh.rotation.z = -0.18;
    rightArm.add(rightArmMesh);
    const rightCuff = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.022, 8, 20), brushedGoldMat);
    rightCuff.rotation.x = Math.PI / 2;
    rightCuff.position.y = -0.1;
    rightArm.add(rightCuff);
    robot.add(rightArm);

    // Head group (tracks pointer and animates expression)
    const head = new THREE.Group();
    head.position.set(0, 1.56, 0);
    robot.add(head);

    // Neck collar
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.032, 10, 24), brushedGoldMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = -0.36;
    head.add(collar);

    // Rounded ceramic head shell (scaled sphere for crisp studio silhouette)
    const headShell = new THREE.Mesh(new THREE.SphereGeometry(0.56, 32, 24), ceramicMat);
    headShell.scale.set(1.18, 0.88, 0.92);
    head.add(headShell);

    // Curved espresso visor lens
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.46, 28, 20), espressoGlassMat);
    visor.scale.set(1.12, 0.56, 0.42);
    visor.position.set(0, 0.02, 0.36);
    head.add(visor);

    // Eyes inside visor
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(0, 0.03, 0.55);
    const eyeGeo = new THREE.CapsuleGeometry(0.062, 0.065, 8, 16);
    const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
    leftEye.position.x = -0.19;
    const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
    rightEye.position.x = 0.19;
    eyeGroup.add(leftEye, rightEye);
    head.add(eyeGroup);

    // Brass ear transducers
    const earGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.11, 20);
    const leftEar = new THREE.Mesh(earGeo, brushedGoldMat);
    leftEar.rotation.z = Math.PI / 2;
    leftEar.position.set(-0.67, 0.01, 0);
    const rightEar = new THREE.Mesh(earGeo, brushedGoldMat);
    rightEar.rotation.z = Math.PI / 2;
    rightEar.position.set(0.67, 0.01, 0);
    head.add(leftEar, rightEar);

    // Delicate laboratory antenna & orb finial
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.028, 0.3, 12), brushedGoldMat);
    stem.position.set(0, 0.62, -0.02);
    head.add(stem);

    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.068, 18, 16), eyeMat);
    orb.position.set(0, 0.79, -0.02);
    head.add(orb);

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
        camera.aspect = nw / nh;
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
      });
    });
    resizeObserver.observe(mount);

    const targetColor = new THREE.Color();
    const accentColor = new THREE.Color();
    const startMs = performance.now();
    let lastMs = startMs;
    let frameId = 0;
    let disposed = false;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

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
      const palette = MOOD_COLORS[currentMood];
      targetColor.setHex(palette.eyeHex);
      accentColor.setHex(palette.accentHex);
      eyeMat.color.lerp(targetColor, Math.min(1, dt * 4));
      eyeMat.emissive.lerp(targetColor, Math.min(1, dt * 4));
      chestRingMat.color.lerp(accentColor, Math.min(1, dt * 4));
      chestRingMat.emissive.lerp(accentColor, Math.min(1, dt * 4));

      const amp = prefersReduced ? 0.015 : 1;
      const floatSpeed = currentMood === 'acting' ? 2.5 : currentMood === 'thinking' ? 1.9 : 1.3;
      const bob = Math.sin(t * floatSpeed) * 0.08 * amp;
      robot.position.y = bob;
      const shadowScale = 1 - bob * 0.65;
      shadowPlane.scale.set(shadowScale, shadowScale, 1);

      const targetYaw = pointerRef.current.x * 0.28 + Math.sin(t * 0.65) * 0.08 * amp;
      const targetPitch = pointerRef.current.y * 0.14 + (currentMood === 'thinking' ? -0.06 : 0);
      head.rotation.y = THREE.MathUtils.damp(head.rotation.y, targetYaw, 4, dt);
      head.rotation.x = THREE.MathUtils.damp(head.rotation.x, targetPitch, 4, dt);
      head.rotation.z = Math.sin(t * 0.9) * (currentMood === 'thinking' ? 0.08 : 0.025) * amp;

      // Subtle blinking every ~4.5s
      const blinkCycle = t % 4.6;
      const blinkScaleY = !prefersReduced && blinkCycle > 4.44 ? 0.16 : currentMood === 'warning' ? 0.72 : 1;
      eyeGroup.scale.y = THREE.MathUtils.damp(eyeGroup.scale.y, blinkScaleY, 16, dt);
      eyeGroup.position.x = THREE.MathUtils.damp(eyeGroup.position.x, pointerRef.current.x * 0.065, 6, dt);

      leftArm.position.y = 0.72 + Math.sin(t * floatSpeed + 0.8) * 0.045 * amp;
      rightArm.position.y = 0.72 + Math.sin(t * floatSpeed + 1.6) * 0.045 * amp;
      if (currentMood === 'acting') {
        rightArm.rotation.x = THREE.MathUtils.damp(rightArm.rotation.x, -0.35, 5, dt);
      } else {
        rightArm.rotation.x = THREE.MathUtils.damp(rightArm.rotation.x, 0, 5, dt);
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
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      shadowTex.dispose();
      envTexture?.dispose();
      renderer.dispose();
    };
  }, [size]);

  const heightClass = size === 'compact' ? 'h-[190px]' : 'h-[260px]';

  return (
    <div className={`relative flex flex-col items-center min-w-0 ${className}`}>
      <div ref={containerRef} className={`w-full min-w-0 overflow-hidden ${heightClass}`}>
        {webglFailed && <RobotSvgFallback mood={mood} />}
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
