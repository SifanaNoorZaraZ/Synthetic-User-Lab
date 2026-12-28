import * as THREE from 'three';

export type RobotMood = 'idle' | 'thinking' | 'acting' | 'complete' | 'warning';

export const MOOD_COLORS: Record<RobotMood, { eyeHex: number; accentHex: number; label: string }> = {
  idle: { eyeHex: 0xcab8dc, accentHex: 0xb08749, label: 'Ready' },
  thinking: { eyeHex: 0xe6c88a, accentHex: 0xd4a95e, label: 'Evaluating' },
  acting: { eyeHex: 0xb8a3d1, accentHex: 0xc9a059, label: 'Inspecting' },
  complete: { eyeHex: 0xebd7aa, accentHex: 0xb08749, label: 'Recorded' },
  warning: { eyeHex: 0xd9968d, accentHex: 0x9c554c, label: 'Attention' },
};

export function detectSoftwareGl(): boolean {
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

export interface LabRobotRig {
  robot: THREE.Group;
  head: THREE.Group;
  eyeGroup: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftHandPivot: THREE.Group;
  rightHandPivot: THREE.Group;
  shadowPlane: THREE.Mesh;
  eyeMat: THREE.MeshStandardMaterial;
  chestRingMat: THREE.MeshStandardMaterial;
  ceramicMat: THREE.MeshPhysicalMaterial;
  warmShellMat: THREE.MeshStandardMaterial;
  espressoGlassMat: THREE.MeshPhysicalMaterial;
  brushedGoldMat: THREE.MeshStandardMaterial;
  burgundyTrimMat: THREE.MeshStandardMaterial;
  shadowTex: THREE.CanvasTexture;
  dispose: () => void;
}

export interface LabRobotRigOptions {
  isHero?: boolean;
  includeHands?: boolean;
  initialMood?: RobotMood;
  useWarmEyes?: boolean;
  burgundyShadowTint?: boolean;
}

/**
 * Single-source-of-truth procedural 3D builder for the Synthetic User Lab robot mascot.
 * Reused across the existing dashboard (compact / showcase) and the cinematic intro film.
 */
export function createLabRobotRig(options: LabRobotRigOptions = {}): LabRobotRig {
  const {
    isHero = false,
    includeHands = false,
    initialMood = 'idle',
    useWarmEyes = isHero,
    burgundyShadowTint = isHero,
  } = options;

  const ceramicMat = new THREE.MeshPhysicalMaterial({
    color: 0xfbf5ec,
    roughness: 0.22,
    metalness: 0.05,
    clearcoat: 0.68,
    clearcoatRoughness: 0.2,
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
    roughness: 0.26,
    metalness: 0.9,
  });

  const burgundyTrimMat = new THREE.MeshStandardMaterial({
    color: 0x6e3029,
    roughness: 0.34,
    metalness: 0.36,
  });

  const eyeMat = new THREE.MeshStandardMaterial({
    color: useWarmEyes ? 0xe6c88a : MOOD_COLORS[initialMood].eyeHex,
    emissive: useWarmEyes ? 0xdfb870 : MOOD_COLORS[initialMood].eyeHex,
    emissiveIntensity: isHero ? 1.2 : 1.15,
    roughness: 0.16,
    metalness: 0.1,
  });

  const chestRingMat = new THREE.MeshStandardMaterial({
    color: MOOD_COLORS[initialMood].accentHex,
    emissive: MOOD_COLORS[initialMood].accentHex,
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
    grad.addColorStop(0, burgundyShadowTint ? 'rgba(38, 26, 19, 0.26)' : 'rgba(38, 26, 19, 0.28)');
    grad.addColorStop(
      0.55,
      burgundyShadowTint ? 'rgba(110, 48, 41, 0.08)' : 'rgba(38, 26, 19, 0.08)',
    );
    grad.addColorStop(1, 'rgba(38, 26, 19, 0)');
    sCtx.fillStyle = grad;
    sCtx.fillRect(0, 0, 128, 128);
  }
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);
  shadowTex.colorSpace = THREE.SRGBColorSpace;
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(isHero ? 2.3 : 2.1, isHero ? 2.3 : 2.1),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -0.18;

  // Composite multi-part robot hierarchy
  const robot = new THREE.Group();

  // Torso (primary silhouette)
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.46, 0.42, 12, 24), ceramicMat);
  torso.position.y = 0.68;
  robot.add(torso);

  // Champagne waist trim ring
  const waistRing = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.045, 12, 32), brushedGoldMat);
  waistRing.rotation.x = Math.PI / 2;
  waistRing.position.y = 0.56;
  robot.add(waistRing);

  if (isHero) {
    const burgundyWaistBand = new THREE.Mesh(
      new THREE.TorusGeometry(0.462, 0.012, 10, 36),
      burgundyTrimMat,
    );
    burgundyWaistBand.rotation.x = Math.PI / 2;
    burgundyWaistBand.position.y = 0.51;
    robot.add(burgundyWaistBand);
  }

  // Lower hover thruster cone
  const thruster = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.12, 0.2, 20), warmShellMat);
  thruster.position.y = 0.22;
  robot.add(thruster);

  // Chest emblem ring
  const chestBezel = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.02, 10, 24), brushedGoldMat);
  chestBezel.position.set(0, 0.78, 0.45);
  robot.add(chestBezel);

  if (isHero) {
    const chestBurgundyRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.116, 0.011, 10, 28),
      burgundyTrimMat,
    );
    chestBurgundyRing.position.set(0, 0.78, 0.458);
    robot.add(chestBurgundyRing);
  }

  const chestCore = new THREE.Mesh(new THREE.CircleGeometry(0.11, 24), chestRingMat);
  chestCore.position.set(0, 0.78, 0.455);
  robot.add(chestCore);

  // Left articulated arm (pivoted at shoulder)
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.68, 0.88, 0);
  const leftArmMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.26, 8, 16), warmShellMat);
  leftArmMesh.position.set(0, -0.16, 0);
  leftArmMesh.rotation.z = includeHands ? 0 : 0.12;
  leftArm.add(leftArmMesh);
  const leftCuff = new THREE.Mesh(new THREE.TorusGeometry(0.108, 0.022, 8, 20), brushedGoldMat);
  leftCuff.rotation.x = Math.PI / 2;
  leftCuff.position.set(includeHands ? 0 : 0.02, -0.27, 0);
  leftArm.add(leftCuff);

  const leftHandPivot = new THREE.Group();
  leftHandPivot.position.set(0, -0.32, 0);
  if (isHero || includeHands) {
    const leftBurgundyCuff = new THREE.Mesh(
      new THREE.TorusGeometry(0.102, 0.009, 8, 20),
      burgundyTrimMat,
    );
    leftBurgundyCuff.rotation.x = Math.PI / 2;
    leftBurgundyCuff.position.set(0, 0.025, 0);
    leftHandPivot.add(leftBurgundyCuff);

    const leftPalm = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 12), ceramicMat);
    leftPalm.scale.set(0.92, 1.04, 0.54);
    leftPalm.position.set(0, -0.068, 0);
    leftHandPivot.add(leftPalm);

    const leftThumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.029, 0.062, 6, 12), ceramicMat);
    leftThumb.position.set(-0.084, -0.036, 0.02);
    leftThumb.rotation.z = 0.58;
    leftHandPivot.add(leftThumb);
  }
  leftArm.add(leftHandPivot);
  robot.add(leftArm);

  // Right articulated arm (pivoted at shoulder for waving & pointing gestures)
  const rightArm = new THREE.Group();
  rightArm.position.set(0.68, 0.88, 0);
  const rightArmMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.108, 0.25, 8, 16), warmShellMat);
  rightArmMesh.position.set(0, -0.16, 0);
  rightArm.add(rightArmMesh);
  const rightCuff = new THREE.Mesh(new THREE.TorusGeometry(0.106, 0.022, 8, 20), brushedGoldMat);
  rightCuff.rotation.x = Math.PI / 2;
  rightCuff.position.set(0, -0.27, 0);
  rightArm.add(rightCuff);

  const rightHandPivot = new THREE.Group();
  rightHandPivot.position.set(0, -0.32, 0);
  if (isHero || includeHands) {
    const rightBurgundyCuff = new THREE.Mesh(
      new THREE.TorusGeometry(0.101, 0.009, 8, 20),
      burgundyTrimMat,
    );
    rightBurgundyCuff.rotation.x = Math.PI / 2;
    rightBurgundyCuff.position.set(0, 0.025, 0);
    rightHandPivot.add(rightBurgundyCuff);

    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.1, 18, 14), ceramicMat);
    palm.scale.set(0.96, 1.08, 0.5);
    palm.position.set(0, -0.075, 0);
    rightHandPivot.add(palm);

    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.068, 6, 12), ceramicMat);
    thumb.position.set(0.088, -0.04, 0.022);
    thumb.rotation.z = -0.58;
    rightHandPivot.add(thumb);
  }
  rightArm.add(rightHandPivot);
  if (!isHero && !includeHands) {
    rightArmMesh.rotation.z = -0.18;
    rightCuff.position.x = -0.02;
  }
  robot.add(rightArm);

  // Head group
  const head = new THREE.Group();
  head.position.set(0, 1.56, 0);
  robot.add(head);

  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.032, 10, 24), brushedGoldMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = -0.36;
  head.add(collar);

  if (isHero) {
    const collarBurgundy = new THREE.Mesh(
      new THREE.TorusGeometry(0.262, 0.01, 10, 28),
      burgundyTrimMat,
    );
    collarBurgundy.rotation.x = Math.PI / 2;
    collarBurgundy.position.y = -0.345;
    head.add(collarBurgundy);
  }

  const headShell = new THREE.Mesh(new THREE.SphereGeometry(0.56, 32, 24), ceramicMat);
  headShell.scale.set(1.18, 0.88, 0.92);
  head.add(headShell);

  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.46, 28, 20), espressoGlassMat);
  visor.scale.set(1.12, 0.56, 0.42);
  visor.position.set(0, 0.02, 0.36);
  head.add(visor);

  const eyeGroup = new THREE.Group();
  eyeGroup.position.set(0, 0.03, 0.55);
  const eyeGeo = new THREE.CapsuleGeometry(0.062, 0.065, 8, 16);
  const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
  leftEye.position.x = -0.19;
  const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
  rightEye.position.x = 0.19;
  eyeGroup.add(leftEye, rightEye);
  head.add(eyeGroup);

  const earGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.11, 20);
  const leftEar = new THREE.Mesh(earGeo, brushedGoldMat);
  leftEar.rotation.z = Math.PI / 2;
  leftEar.position.set(-0.67, 0.01, 0);
  const rightEar = new THREE.Mesh(earGeo, brushedGoldMat);
  rightEar.rotation.z = Math.PI / 2;
  rightEar.position.set(0.67, 0.01, 0);
  head.add(leftEar, rightEar);

  if (isHero) {
    const earAccentGeo = new THREE.TorusGeometry(0.105, 0.01, 8, 24);
    const leftEarAccent = new THREE.Mesh(earAccentGeo, burgundyTrimMat);
    leftEarAccent.rotation.y = Math.PI / 2;
    leftEarAccent.position.set(-0.728, 0.01, 0);
    const rightEarAccent = new THREE.Mesh(earAccentGeo, burgundyTrimMat);
    rightEarAccent.rotation.y = Math.PI / 2;
    rightEarAccent.position.set(0.728, 0.01, 0);
    head.add(leftEarAccent, rightEarAccent);
  }

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.028, 0.3, 12), brushedGoldMat);
  stem.position.set(0, 0.62, -0.02);
  head.add(stem);

  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.068, 18, 16), eyeMat);
  orb.position.set(0, 0.79, -0.02);
  head.add(orb);

  const dispose = () => {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const cleanupObj = (obj: THREE.Object3D) => {
      if (obj instanceof THREE.Mesh) {
        if (!disposedGeos.has(obj.geometry)) {
          obj.geometry.dispose();
          disposedGeos.add(obj.geometry);
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (!disposedMats.has(m)) {
            m.dispose();
            disposedMats.add(m);
          }
        });
      }
    };
    robot.traverse(cleanupObj);
    cleanupObj(shadowPlane);
    shadowTex.dispose();
  };

  return {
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
    ceramicMat,
    warmShellMat,
    espressoGlassMat,
    brushedGoldMat,
    burgundyTrimMat,
    shadowTex,
    dispose,
  };
}
