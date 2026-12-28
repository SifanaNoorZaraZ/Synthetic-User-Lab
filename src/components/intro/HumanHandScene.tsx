import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { detectSoftwareGl } from './robotBuilder.ts';

interface HumanHandSceneProps {
  /** Scroll-driven progress in [0, 1]. Contact occurs around 0.56–0.70. */
  progressRef: React.MutableRefObject<number>;
  className?: string;
}

interface FingerSpec {
  basePos: [number, number, number];
  lengths: [number, number, number];
  radii: [number, number, number];
  curl: [number, number, number];
  splayZ: number;
  spreadY?: number;
  isThumb?: boolean;
  isIndex?: boolean;
}

function createSkinTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && bCtx) {
    // Warm natural skin tone gradient with subtle rose undertone
    const grad = cCtx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#c89578');
    grad.addColorStop(0.5, '#ba8468');
    grad.addColorStop(1, '#a77055');
    cCtx.fillStyle = grad;
    cCtx.fillRect(0, 0, size, size);

    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    // Subtle organic skin pores and soft tonal variation
    let seed = 4219;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 1200; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 0.6 + rand() * 2.2;
      const alpha = 0.02 + rand() * 0.04;
      cCtx.fillStyle = rand() > 0.45 ? `rgba(142, 84, 62, ${alpha})` : `rgba(225, 184, 155, ${alpha})`;
      cCtx.beginPath();
      cCtx.arc(x, y, r, 0, Math.PI * 2);
      cCtx.fill();

      const shade = Math.round(112 + rand() * 34);
      bCtx.fillStyle = `rgba(${shade},${shade},${shade},0.35)`;
      bCtx.beginPath();
      bCtx.arc(x, y, r * 0.8, 0, Math.PI * 2);
      bCtx.fill();
    }

    // Delicate palm crease lines
    bCtx.strokeStyle = 'rgba(72,72,72,0.4)';
    bCtx.lineWidth = 1.4;
    for (let i = 0; i < 6; i++) {
      bCtx.beginPath();
      bCtx.moveTo(rand() * size, 30 + i * 34);
      bCtx.quadraticCurveTo(size * 0.5, 45 + i * 34 + (rand() - 0.5) * 26, size, 35 + i * 34);
      bCtx.stroke();
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;

  return { map, bump };
}

function createGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255, 248, 228, 1)');
    grad.addColorStop(0.22, 'rgba(232, 198, 130, 0.88)');
    grad.addColorStop(0.55, 'rgba(176, 120, 74, 0.28)');
    grad.addColorStop(1, 'rgba(110, 48, 41, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds the human hand extending rightward (+X) so its index fingertip terminates cleanly
 * at local indexTipOffset for exact 3D fingertip rendezvous.
 */
function buildHumanHand(skinTex: { map: THREE.CanvasTexture; bump: THREE.CanvasTexture }) {
  const group = new THREE.Group();

  const skinMat = new THREE.MeshPhysicalMaterial({
    map: skinTex.map,
    bumpMap: skinTex.bump,
    bumpScale: 0.022,
    color: 0xc89276,
    roughness: 0.62,
    metalness: 0.0,
    sheen: 0.42,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color(0xe6a88a),
    emissive: new THREE.Color(0x2d140e),
    emissiveIntensity: 0.07,
    clearcoat: 0.04,
    clearcoatRoughness: 0.75,
  });

  const nailMat = new THREE.MeshPhysicalMaterial({
    color: 0xe6c7b5,
    roughness: 0.24,
    metalness: 0.04,
    clearcoat: 0.72,
    clearcoatRoughness: 0.16,
  });

  const sleeveMat = new THREE.MeshStandardMaterial({
    color: 0x241712,
    roughness: 0.9,
    metalness: 0.04,
  });

  const sleeveAccentMat = new THREE.MeshStandardMaterial({
    color: 0x7c3a32,
    roughness: 0.52,
    metalness: 0.22,
  });

  // Forearm smoothly tapered into wrist with zero hard seam
  const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.39, 2.35, 32), skinMat);
  forearm.rotation.z = Math.PI / 2;
  forearm.scale.set(0.72, 1, 1.06);
  forearm.position.set(-2.06, -0.02, 0);
  group.add(forearm);

  // Tailored dark espresso sleeve edge far left
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.48, 1.95, 32), sleeveMat);
  sleeve.rotation.z = Math.PI / 2;
  sleeve.scale.set(0.84, 1, 1.08);
  sleeve.position.set(-3.75, -0.04, 0);
  group.add(sleeve);

  const cuffLine = new THREE.Mesh(new THREE.TorusGeometry(0.405, 0.015, 10, 32), sleeveAccentMat);
  cuffLine.rotation.y = Math.PI / 2;
  cuffLine.scale.set(1.06, 0.84, 1);
  cuffLine.position.set(-2.82, -0.04, 0);
  group.add(cuffLine);

  // Seamless sculpted wrist bridge connecting forearm into palm
  const wrist = new THREE.Mesh(new THREE.SphereGeometry(0.36, 28, 20), skinMat);
  wrist.scale.set(1.42, 0.56, 1.08);
  wrist.position.set(-1.02, 0.0, 0.01);
  group.add(wrist);

  // Sculpted organic palm
  const palmCore = new THREE.Mesh(new THREE.SphereGeometry(0.56, 32, 24), skinMat);
  palmCore.scale.set(1.32, 0.44, 0.94);
  palmCore.position.set(-0.56, 0.02, 0.01);
  palmCore.rotation.z = 0.05;
  group.add(palmCore);

  // Thenar pad (fleshy thumb mound)
  const thenar = new THREE.Mesh(new THREE.SphereGeometry(0.28, 22, 18), skinMat);
  thenar.scale.set(1.25, 0.66, 0.82);
  thenar.position.set(-0.74, -0.1, 0.34);
  thenar.rotation.y = 0.35;
  group.add(thenar);

  // Hypothenar outer ridge
  const hypo = new THREE.Mesh(new THREE.SphereGeometry(0.24, 20, 16), skinMat);
  hypo.scale.set(1.38, 0.56, 0.68);
  hypo.position.set(-0.62, -0.04, -0.34);
  group.add(hypo);

  // Subtle dorsal tendon ridges for lifelike light catch
  const tendonOffsets = [0.22, 0.04, -0.14, -0.3];
  tendonOffsets.forEach((zOff) => {
    const tendon = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.56, 6, 12), skinMat);
    tendon.rotation.z = Math.PI / 2 + 0.04;
    tendon.scale.set(0.6, 1, 1);
    tendon.position.set(-0.52, 0.19, zOff);
    group.add(tendon);
  });

  // Fingers in natural Michelangelo-inspired graceful poise; index extended to meet robot
  const specs: FingerSpec[] = [
    // Thumb (lower front, softly relaxed)
    {
      basePos: [-0.55, -0.12, 0.42],
      lengths: [0.34, 0.28, 0.24],
      radii: [0.11, 0.092, 0.078],
      curl: [-0.22, -0.18, -0.12],
      splayZ: -0.22,
      spreadY: -0.58,
      isThumb: true,
    },
    // Index finger (gracefully extended horizontally to meet the robot fingertip)
    {
      basePos: [0.02, 0.12, 0.24],
      lengths: [0.44, 0.31, 0.26],
      radii: [0.095, 0.082, 0.069],
      curl: [-0.04, -0.05, -0.04],
      splayZ: -0.02,
      spreadY: -0.08,
      isIndex: true,
    },
    // Middle finger (slightly relaxed downward curve)
    {
      basePos: [0.08, 0.1, 0.04],
      lengths: [0.48, 0.34, 0.27],
      radii: [0.098, 0.084, 0.07],
      curl: [-0.18, -0.24, -0.22],
      splayZ: -0.08,
      spreadY: 0.02,
    },
    // Ring finger
    {
      basePos: [0.02, 0.05, -0.16],
      lengths: [0.44, 0.3, 0.25],
      radii: [0.09, 0.078, 0.065],
      curl: [-0.28, -0.34, -0.28],
      splayZ: -0.14,
      spreadY: 0.1,
    },
    // Pinky finger
    {
      basePos: [-0.08, -0.02, -0.34],
      lengths: [0.34, 0.24, 0.2],
      radii: [0.078, 0.068, 0.056],
      curl: [-0.36, -0.4, -0.34],
      splayZ: -0.22,
      spreadY: 0.18,
    },
  ];

  const fingerPivots: THREE.Group[] = [];
  let indexTipMarker: THREE.Object3D | null = null;

  specs.forEach((spec) => {
    const root = new THREE.Group();
    root.position.set(...spec.basePos);
    root.rotation.y = spec.spreadY ?? 0;
    root.rotation.z = spec.splayZ;
    group.add(root);
    fingerPivots.push(root);

    let parent: THREE.Object3D = root;
    spec.lengths.forEach((len, segIdx) => {
      const joint = new THREE.Group();
      joint.rotation.z = spec.curl[segIdx];
      parent.add(joint);

      const knuckle = new THREE.Mesh(
        new THREE.SphereGeometry(spec.radii[segIdx] * 1.03, 18, 14),
        skinMat,
      );
      knuckle.scale.set(1.05, 0.88, 0.96);
      joint.add(knuckle);

      const nextR = spec.radii[segIdx + 1] ?? spec.radii[segIdx] * 0.82;
      const seg = new THREE.Mesh(
        new THREE.CylinderGeometry(nextR, spec.radii[segIdx], len, 18),
        skinMat,
      );
      seg.rotation.z = -Math.PI / 2;
      seg.position.x = len * 0.5;
      seg.scale.set(0.86, 1, 0.96);
      joint.add(seg);

      // Rounded fingertip + fingernail on distal phalanx
      if (segIdx === 2) {
        const tip = new THREE.Mesh(new THREE.SphereGeometry(nextR * 1.02, 18, 14), skinMat);
        tip.scale.set(1.16, 0.82, 0.92);
        tip.position.x = len;
        joint.add(tip);

        const nail = new THREE.Mesh(new THREE.SphereGeometry(nextR * 0.72, 16, 10), nailMat);
        nail.scale.set(1.18, 0.34, 0.78);
        nail.position.set(len - 0.012, nextR * 0.56, 0);
        joint.add(nail);

        if (spec.isIndex) {
          const marker = new THREE.Object3D();
          marker.position.set(len + nextR * 1.05, 0, 0);
          joint.add(marker);
          indexTipMarker = marker;
        }
      }

      const nextMount = new THREE.Group();
      nextMount.position.x = len;
      joint.add(nextMount);
      parent = nextMount;
    });
  });

  // Gentle organic silhouette tilt reminiscent of classical reach
  group.rotation.x = 0.24;
  group.rotation.z = -0.05;

  return { group, fingerPivots, indexTipMarker, skinMat };
}

/**
 * Builds our robot mascot's articulated hand extending leftward (-X), matching LabRobot's
 * exact ceramic / warm shell / brushed champagne gold / espresso / burgundy materials.
 */
function buildRobotHand() {
  const group = new THREE.Group();

  const ceramicMat = new THREE.MeshPhysicalMaterial({
    color: 0xfbf5ec,
    roughness: 0.2,
    metalness: 0.08,
    clearcoat: 0.78,
    clearcoatRoughness: 0.16,
  });

  const warmShellMat = new THREE.MeshStandardMaterial({
    color: 0xe6d7c4,
    roughness: 0.4,
    metalness: 0.16,
  });

  const brushedGoldMat = new THREE.MeshStandardMaterial({
    color: 0xc29858,
    roughness: 0.24,
    metalness: 0.92,
  });

  const espressoMat = new THREE.MeshPhysicalMaterial({
    color: 0x221610,
    roughness: 0.1,
    metalness: 0.2,
    clearcoat: 0.95,
  });

  const burgundyMat = new THREE.MeshStandardMaterial({
    color: 0x6e3029,
    roughness: 0.32,
    metalness: 0.42,
  });

  const tipGlowMat = new THREE.MeshStandardMaterial({
    color: 0xebd197,
    emissive: 0xdfb870,
    emissiveIntensity: 1.25,
    roughness: 0.16,
    metalness: 0.1,
  });

  // Forearm extending right (+X) with rounded closed wrist fairing
  const forearmShell = new THREE.Mesh(
    new THREE.CylinderGeometry(0.41, 0.3, 2.3, 32),
    warmShellMat,
  );
  forearmShell.rotation.z = Math.PI / 2;
  forearmShell.scale.set(0.82, 1, 1.04);
  forearmShell.position.set(2.24, -0.02, 0);
  group.add(forearmShell);

  // Rounded front end-cap dome sealing the forearm cuff cleanly around the gimbal joint
  const cuffCap = new THREE.Mesh(new THREE.SphereGeometry(0.31, 24, 18), warmShellMat);
  cuffCap.scale.set(0.58, 0.84, 1.04);
  cuffCap.position.set(1.12, -0.02, 0);
  group.add(cuffCap);

  const forearmPlate = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.24, 1.55, 10, 20),
    ceramicMat,
  );
  forearmPlate.rotation.z = Math.PI / 2;
  forearmPlate.scale.set(0.7, 1, 1.12);
  forearmPlate.position.set(2.15, 0.13, 0);
  group.add(forearmPlate);

  // Precision brass & burgundy wrist gimbal rings (signature LabRobot detailing)
  const wristRing = new THREE.Mesh(new THREE.TorusGeometry(0.315, 0.036, 12, 32), brushedGoldMat);
  wristRing.rotation.y = Math.PI / 2;
  wristRing.scale.set(1.02, 0.86, 1);
  wristRing.position.set(1.08, -0.01, 0);
  group.add(wristRing);

  const wristBurgundy = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.014, 10, 32), burgundyMat);
  wristBurgundy.rotation.y = Math.PI / 2;
  wristBurgundy.scale.set(1.02, 0.86, 1);
  wristBurgundy.position.set(1.18, -0.01, 0);
  group.add(wristBurgundy);

  // Dark inner servo wrist core
  const wristCore = new THREE.Mesh(new THREE.SphereGeometry(0.23, 24, 18), espressoMat);
  wristCore.position.set(0.95, 0.0, 0);
  group.add(wristCore);

  // Sculpted ceramic dorsal palm shell
  const palmShell = new THREE.Mesh(new THREE.SphereGeometry(0.54, 30, 22), ceramicMat);
  palmShell.scale.set(1.24, 0.44, 0.94);
  palmShell.position.set(0.54, 0.03, 0.01);
  palmShell.rotation.z = -0.05;
  group.add(palmShell);

  // Inset espresso emblem accent on back of hand
  const dorsalRing = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.02, 10, 28), brushedGoldMat);
  dorsalRing.rotation.x = Math.PI / 2;
  dorsalRing.position.set(0.58, 0.265, 0.01);
  group.add(dorsalRing);

  const dorsalCore = new THREE.Mesh(new THREE.CircleGeometry(0.145, 24), tipGlowMat);
  dorsalCore.rotation.x = -Math.PI / 2;
  dorsalCore.position.set(0.58, 0.268, 0.01);
  group.add(dorsalCore);

  // Inner espresso mechanical palm cavity
  const palmCore = new THREE.Mesh(new THREE.SphereGeometry(0.42, 22, 16), espressoMat);
  palmCore.scale.set(1.16, 0.36, 0.88);
  palmCore.position.set(0.54, -0.08, 0.01);
  group.add(palmCore);

  // Articulated robotic fingers extending leftward (-X), mirrored to face the human hand
  const specs: FingerSpec[] = [
    {
      basePos: [0.54, -0.12, 0.42],
      lengths: [0.34, 0.27, 0.22],
      radii: [0.105, 0.088, 0.072],
      curl: [0.24, 0.18, 0.12],
      splayZ: 0.22,
      spreadY: 0.56,
      isThumb: true,
    },
    {
      basePos: [-0.02, 0.12, 0.24],
      lengths: [0.43, 0.31, 0.25],
      radii: [0.092, 0.078, 0.066],
      curl: [0.04, 0.05, 0.04],
      splayZ: 0.02,
      spreadY: 0.08,
      isIndex: true,
    },
    {
      basePos: [-0.08, 0.1, 0.04],
      lengths: [0.47, 0.33, 0.26],
      radii: [0.094, 0.08, 0.068],
      curl: [0.18, 0.24, 0.22],
      splayZ: 0.08,
      spreadY: -0.02,
    },
    {
      basePos: [-0.02, 0.05, -0.16],
      lengths: [0.43, 0.29, 0.24],
      radii: [0.088, 0.076, 0.062],
      curl: [0.28, 0.34, 0.28],
      splayZ: 0.14,
      spreadY: -0.1,
    },
    {
      basePos: [0.08, -0.02, -0.34],
      lengths: [0.34, 0.23, 0.2],
      radii: [0.076, 0.066, 0.054],
      curl: [0.36, 0.4, 0.34],
      splayZ: 0.22,
      spreadY: -0.18,
    },
  ];

  const fingerPivots: THREE.Group[] = [];
  let indexTipMarker: THREE.Object3D | null = null;

  specs.forEach((spec) => {
    const root = new THREE.Group();
    root.position.set(...spec.basePos);
    root.rotation.y = spec.spreadY ?? 0;
    root.rotation.z = spec.splayZ;
    group.add(root);
    fingerPivots.push(root);

    let parent: THREE.Object3D = root;
    spec.lengths.forEach((len, segIdx) => {
      const joint = new THREE.Group();
      joint.rotation.z = spec.curl[segIdx];
      parent.add(joint);

      // Espresso joint orb + brass gimbal ring
      const knuckle = new THREE.Mesh(
        new THREE.SphereGeometry(spec.radii[segIdx] * 0.96, 16, 12),
        espressoMat,
      );
      joint.add(knuckle);

      const jointRing = new THREE.Mesh(
        new THREE.TorusGeometry(spec.radii[segIdx] * 0.94, 0.015, 8, 20),
        segIdx === 1 ? brushedGoldMat : burgundyMat,
      );
      jointRing.rotation.x = Math.PI / 2;
      joint.add(jointRing);

      // Ceramic phalanx shell
      const nextR = spec.radii[segIdx + 1] ?? spec.radii[segIdx] * 0.84;
      const seg = new THREE.Mesh(
        new THREE.CylinderGeometry(spec.radii[segIdx] * 0.98, nextR * 0.98, len * 0.86, 18),
        segIdx === 0 ? warmShellMat : ceramicMat,
      );
      seg.rotation.z = -Math.PI / 2;
      seg.position.x = -len * 0.5;
      seg.scale.set(0.86, 1, 0.95);
      joint.add(seg);

      if (segIdx === 2) {
        const tip = new THREE.Mesh(
          new THREE.SphereGeometry(nextR * 1.0, 18, 14),
          spec.isIndex ? tipGlowMat : ceramicMat,
        );
        tip.scale.set(1.16, 0.82, 0.92);
        tip.position.x = -len;
        joint.add(tip);

        if (spec.isIndex) {
          const haloRing = new THREE.Mesh(
            new THREE.TorusGeometry(nextR * 0.95, 0.012, 8, 22),
            brushedGoldMat,
          );
          haloRing.rotation.y = Math.PI / 2;
          haloRing.position.x = -len + 0.04;
          joint.add(haloRing);

          const marker = new THREE.Object3D();
          marker.position.set(-len - nextR * 1.05, 0, 0);
          joint.add(marker);
          indexTipMarker = marker;
        }
      }

      const nextMount = new THREE.Group();
      nextMount.position.x = -len;
      joint.add(nextMount);
      parent = nextMount;
    });
  });

  group.rotation.x = 0.24;
  group.rotation.z = 0.05;

  return { group, fingerPivots, indexTipMarker, tipGlowMat };
}

function HandConnectionSvgFallback() {
  return (
    <div className="w-full h-full flex items-center justify-center">
      <svg viewBox="0 0 800 320" className="w-full max-w-3xl h-auto" role="img" aria-label="Human and robot hands connecting fingertips">
        <defs>
          <radialGradient id="touchGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fff4d6" stopOpacity="0.95" />
            <stop offset="35%" stopColor="#c29858" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#6e3029" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="400" cy="160" r="95" fill="url(#touchGlow)" />
        {/* Stylized human reach */}
        <path
          d="M40 190 C140 185 210 175 268 164 L394 158 C399 158 399 166 394 167 L292 178 C320 190 315 212 276 210 L215 212 C160 225 100 232 40 236 Z"
          fill="#c89476"
          opacity="0.92"
        />
        {/* Stylized robot reach */}
        <path
          d="M760 190 C660 185 590 175 532 164 L406 158 C401 158 401 166 406 167 L508 178 C480 190 485 212 524 210 L585 212 C640 225 700 232 760 236 Z"
          fill="#f2e9dc"
          stroke="#c29858"
          strokeWidth="2.2"
        />
        <circle cx="400" cy="162" r="9" fill="#fff7e2" />
      </svg>
    </div>
  );
}

export const HumanHandScene: React.FC<HumanHandSceneProps> = ({ progressRef, className = '' }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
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
    const width = Math.max(240, mount.clientWidth || window.innerWidth);
    const height = Math.max(220, mount.clientHeight || window.innerHeight);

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
    renderer.toneMappingExposure = 1.15;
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
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    const computeCameraZ = (asp: number) => {
      if (asp < 0.72) return 9.6;
      if (asp < 1.05) return 7.9;
      if (asp < 1.45) return 6.4;
      return 5.4;
    };
    camera.position.set(0, 0.35, computeCameraZ(width / height));
    camera.lookAt(0, 0.02, 0);

    let envTexture: THREE.Texture | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTexture;
      pmrem.dispose();
    } catch {
      // Proceed gracefully with direct studio lights
    }

    // Dramatic dark-cinema rim & chiaroscuro lighting
    const hemi = new THREE.HemisphereLight(0xf6dfc0, 0x1a0e0b, 0.42);
    scene.add(hemi);

    const warmKey = new THREE.DirectionalLight(0xffdfb0, 1.85);
    warmKey.position.set(-2.5, 4.2, 3.2);
    scene.add(warmKey);

    const champagneRim = new THREE.DirectionalLight(0xd9b36f, 2.15);
    champagneRim.position.set(2.8, 2.6, -2.8);
    scene.add(champagneRim);

    const burgundyBack = new THREE.DirectionalLight(0x8e3b33, 1.1);
    burgundyBack.position.set(-1.5, -2.2, -2.0);
    scene.add(burgundyBack);

    // Dynamic point light ignited at fingertip contact
    const sparkLight = new THREE.PointLight(0xffdf9e, 0, 8, 1.8);
    sparkLight.position.set(0, 0.1, 0.25);
    scene.add(sparkLight);

    const skinTex = createSkinTextures();
    const glowTex = createGlowSpriteTexture();

    const human = buildHumanHand(skinTex);
    const robot = buildRobotHand();
    scene.add(human.group);
    scene.add(robot.group);

    // Measure exact local fingertip offset once so fingertips kiss accurately at x = 0
    human.group.updateMatrixWorld(true);
    robot.group.updateMatrixWorld(true);
    const _v = new THREE.Vector3();
    const humanTipLocal = new THREE.Vector3(1.06, 0.08, 0.24);
    const robotTipLocal = new THREE.Vector3(-1.06, 0.08, 0.24);
    if (human.indexTipMarker) {
      (human.indexTipMarker as THREE.Object3D).getWorldPosition(_v);
      humanTipLocal.copy(_v);
    }
    if (robot.indexTipMarker) {
      (robot.indexTipMarker as THREE.Object3D).getWorldPosition(_v);
      robotTipLocal.copy(_v);
    }

    // Ethereal contact spark core & soft additive halo (keeps both fingertips clearly visible inside the glow)
    const sparkCoreMat = new THREE.MeshBasicMaterial({
      color: 0xfff5dc,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparkCore = new THREE.Mesh(new THREE.SphereGeometry(0.042, 18, 14), sparkCoreMat);
    sparkCore.position.set(0, humanTipLocal.y, humanTipLocal.z);
    scene.add(sparkCore);

    const haloPlaneMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const haloPlane = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), haloPlaneMat);
    haloPlane.position.set(0, humanTipLocal.y, humanTipLocal.z - 0.08);
    scene.add(haloPlane);

    const ringCount = 3;
    const rings: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
    for (let i = 0; i < ringCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i === 1 ? 0xd9a86c : 0xf4e0b8,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.008, 8, 64), mat);
      mesh.position.set(0, humanTipLocal.y, humanTipLocal.z);
      scene.add(mesh);
      rings.push({ mesh, mat });
    }

    // 620-particle luminous 3D dissolve/burst field radiating from the fingertip connection
    const PARTICLE_COUNT = 620;
    const pPositions = new Float32Array(PARTICLE_COUNT * 3);
    const pColors = new Float32Array(PARTICLE_COUNT * 3);
    const pDirs = new Float32Array(PARTICLE_COUNT * 3);
    const pSeeds = new Float32Array(PARTICLE_COUNT);
    const pSpeeds = new Float32Array(PARTICLE_COUNT);

    const palette = [
      new THREE.Color(0xfff4d8), // warm ivory
      new THREE.Color(0xe6c88a), // champagne gold
      new THREE.Color(0xc29858), // antique gold
      new THREE.Color(0xb85f54), // luminous burgundy ember
    ];

    let s = 9187;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(2 * rand() - 1);
      // Slight horizontal & ring emphasis for cinematic depth
      const dx = Math.sin(phi) * Math.cos(theta) * (1.25 + rand() * 0.4);
      const dy = Math.cos(phi) * (0.85 + rand() * 0.35);
      const dz = Math.sin(phi) * Math.sin(theta) * 0.9;
      const mag = Math.hypot(dx, dy, dz) || 1;
      pDirs[i * 3] = dx / mag;
      pDirs[i * 3 + 1] = dy / mag;
      pDirs[i * 3 + 2] = dz / mag;
      pSeeds[i] = rand();
      pSpeeds[i] = 0.7 + rand() * 2.8;

      const c = palette[Math.floor(rand() * palette.length)];
      pColors[i * 3] = c.r;
      pColors[i * 3 + 1] = c.g;
      pColors[i * 3 + 2] = c.b;
    }

    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(pColors, 3));

    const pMat = new THREE.PointsMaterial({
      size: 0.072,
      map: glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);

    // Subtle ambient stardust drifting across the dark cinema stage
    const DUST_COUNT = 140;
    const dPos = new Float32Array(DUST_COUNT * 3);
    const dPhase = new Float32Array(DUST_COUNT);
    for (let i = 0; i < DUST_COUNT; i++) {
      dPos[i * 3] = (rand() - 0.5) * 9.5;
      dPos[i * 3 + 1] = (rand() - 0.5) * 5.2;
      dPos[i * 3 + 2] = (rand() - 0.5) * 4.0 - 0.5;
      dPhase[i] = rand() * Math.PI * 2;
    }
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
    const dMat = new THREE.PointsMaterial({
      size: 0.045,
      map: glowTex,
      color: 0xd9b878,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const dust = new THREE.Points(dGeo, dMat);
    scene.add(dust);

    const motionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    let prefersReduced = Boolean(motionQuery?.matches);
    const onMotionChange = (ev: MediaQueryListEvent) => {
      prefersReduced = ev.matches;
    };
    motionQuery?.addEventListener?.('change', onMotionChange);

    let resizeRafId = 0;
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const nw = Math.max(200, Math.round(entry.contentRect.width));
      const nh = Math.max(200, Math.round(entry.contentRect.height));
      if (resizeRafId) window.cancelAnimationFrame(resizeRafId);
      resizeRafId = window.requestAnimationFrame(() => {
        resizeRafId = 0;
        if (disposed) return;
        camera.aspect = nw / nh;
        camera.position.z = computeCameraZ(nw / nh);
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
      });
    });
    resizeObserver.observe(mount);

    const startMs = performance.now();
    let lastMs = startMs;
    let smoothProgress = progressRef.current;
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

    const easeInOutCubic = (x: number) =>
      x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastMs) / 1000);
      const t = (now - startMs) / 1000;
      lastMs = now;

      const rawTarget = prefersReduced ? 0.62 : THREE.MathUtils.clamp(progressRef.current, 0, 1);
      smoothProgress = THREE.MathUtils.damp(smoothProgress, rawTarget, 5.2, dt);

      // Phase 1 (0 -> 0.56): hands glide smoothly together until fingertips meet precisely
      const approach = easeInOutCubic(THREE.MathUtils.clamp(smoothProgress / 0.56, 0, 1));
      // Phase 2 (0.54 -> 1.0): radiant connection glow & particle dissolve expansion
      const burst = THREE.MathUtils.clamp((smoothProgress - 0.52) / 0.48, 0, 1);
      const contactPulse = Math.exp(-Math.pow((smoothProgress - 0.58) / 0.14, 2));

      const amp = prefersReduced ? 0 : 1;
      const driftY = Math.sin(t * 0.9) * 0.045 * amp * (1 - approach * 0.6);
      const sep = (1 - approach) * 1.48;

      // Exact tip alignment at sep === 0
      human.group.position.set(
        -humanTipLocal.x - sep,
        driftY,
        0,
      );
      robot.group.position.set(
        -robotTipLocal.x + sep,
        -driftY * 0.7,
        0,
      );

      // Subtle living finger breath before touch
      const fingerSwell = Math.sin(t * 1.35) * 0.025 * amp * (1 - approach * 0.5);
      human.fingerPivots.forEach((p, idx) => {
        if (idx === 1) return; // keep index steady for exact alignment
        p.rotation.z = [-0.22, -0.02, -0.08, -0.14, -0.22][idx] + fingerSwell * (idx * 0.4);
      });
      robot.fingerPivots.forEach((p, idx) => {
        if (idx === 1) return;
        p.rotation.z = [0.22, 0.02, 0.08, 0.14, 0.22][idx] - fingerSwell * (idx * 0.4);
      });

      // Contact energy & dynamic illumination on both skin and ceramic contours
      const touchIntensity = THREE.MathUtils.clamp(contactPulse * 1.1 + burst * 0.5, 0, 1.25);
      sparkLight.intensity = prefersReduced ? 2.8 : touchIntensity * 7.2 + Math.sin(t * 3.1) * 0.35 * touchIntensity;
      robot.tipGlowMat.emissiveIntensity = 1.2 + touchIntensity * 1.85;

      sparkCoreMat.opacity = prefersReduced ? 0.5 : Math.min(0.88, touchIntensity * 0.82);
      const coreScale = 0.65 + touchIntensity * 1.05 + Math.sin(t * 3.4) * 0.1 * amp;
      sparkCore.scale.setScalar(coreScale);

      haloPlaneMat.opacity = prefersReduced ? 0.42 : Math.min(0.78, contactPulse * 0.72 + burst * 0.28);
      haloPlane.scale.setScalar(0.55 + contactPulse * 0.82 + burst * 1.3);

      // Concentric ripple rings expanding outward from the touch point
      rings.forEach((ring, i) => {
        const localT = THREE.MathUtils.clamp((burst * 1.35 - i * 0.18), 0, 1);
        ring.mesh.scale.setScalar(0.4 + localT * (6.2 + i * 2.4));
        ring.mesh.rotation.y = Math.sin(t * 0.35 + i) * 0.28;
        ring.mesh.rotation.x = Math.cos(t * 0.28 + i) * 0.2;
        ring.mat.opacity = prefersReduced
          ? (i === 0 ? 0.28 : 0)
          : Math.sin(localT * Math.PI) * (0.62 - i * 0.14);
      });

      // Luminous 3D particle burst & graceful spiral dissolve
      const pAttr = pGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = pAttr.array as Float32Array;
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const seed = pSeeds[i];
        const speed = pSpeeds[i];
        const baseX = pDirs[i * 3];
        const baseY = pDirs[i * 3 + 1];
        const baseZ = pDirs[i * 3 + 2];

        if (burst > 0.01) {
          const travel = Math.pow(burst, 0.72) * speed * 1.55;
          const swirl = (seed - 0.5) * burst * 1.65;
          const cosS = Math.cos(swirl);
          const sinS = Math.sin(swirl);
          const rx = baseX * cosS - baseY * sinS;
          const ry = baseX * sinS + baseY * cosS;
          arr[i * 3] = rx * travel + Math.sin(t * 0.9 + seed * 12) * 0.04 * amp;
          arr[i * 3 + 1] = humanTipLocal.y + ry * travel + Math.cos(t * 0.8 + seed * 10) * 0.04 * amp;
          arr[i * 3 + 2] = humanTipLocal.z + baseZ * travel;
        } else {
          // Subtle magnetic spark drift drawn toward the shrinking gap between fingertips
          const orbit = t * (0.7 + seed * 0.6) + seed * Math.PI * 2;
          const radius = (0.15 + seed * 0.55) * (0.4 + sep * 0.6);
          arr[i * 3] = Math.cos(orbit) * radius * (1.2 + sep * 0.45);
          arr[i * 3 + 1] = humanTipLocal.y + Math.sin(orbit * 1.3) * radius * 0.55;
          arr[i * 3 + 2] = humanTipLocal.z + Math.sin(orbit * 0.7) * radius * 0.45;
        }
      }
      pAttr.needsUpdate = true;
      pMat.opacity = prefersReduced
        ? 0.45
        : burst > 0.01
          ? Math.max(0.18, 0.95 - burst * 0.35)
          : 0.25 + approach * 0.58;

      // Subtle slow parallax breathing on camera
      camera.position.x = Math.sin(t * 0.24) * 0.14 * amp;
      camera.position.y = 0.32 + Math.cos(t * 0.2) * 0.08 * amp;
      camera.lookAt(0, 0.04, 0);

      dust.rotation.y = t * 0.018 * amp;
      dust.position.y = Math.sin(t * 0.22) * 0.08 * amp;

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
      motionQuery?.removeEventListener?.('change', onMotionChange);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      skinTex.map.dispose();
      skinTex.bump.dispose();
      glowTex.dispose();
      envTexture?.dispose();
      renderer.dispose();
    };
  }, [progressRef]);

  return (
    <div ref={containerRef} className={`w-full h-full ${className}`}>
      {webglFailed && <HandConnectionSvgFallback />}
    </div>
  );
};
