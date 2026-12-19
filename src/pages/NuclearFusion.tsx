import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  Info,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

const TWO_PI = Math.PI * 2;
const FIELD_PERIODS = 5;

type ConfinementMode = "stellarator" | "helical" | "tokamak";

interface GeometryConfig {
  mode: ConfinementMode;
  majorRadius: number;
  minorRadius: number;
  twist: number;
  fieldPeriods: number;
  cutaway: boolean;
}

/**
 * Computes a point on a nested magnetic flux surface (rho in [0, 1]).
 * - Stellarator / Helical: Fourier-mode W7-X-inspired rotating ellipse + bean/triangular shaping
 *   with helical magnetic axis excursion (strictly 2*PI periodic for any integer fieldPeriods).
 * - Tokamak: Axisymmetric D-shaped Miller equilibrium with outboard Shafranov shift.
 */
function confinementPoint(
  u: number,
  v: number,
  rho: number,
  cfg: GeometryConfig,
  out = new THREE.Vector3()
): THREE.Vector3 {
  const { mode, majorRadius: R0, minorRadius: a, twist, fieldPeriods: N } = cfg;

  if (mode === "tokamak") {
    const kappa = 1.48 + 0.18 * twist; // vertical elongation
    const delta = 0.34; // triangularity (D-shape)
    const shafranov = 0.14 * (1 - rho * rho);
    const localR = R0 + shafranov + rho * a * Math.cos(v + delta * Math.sin(v));
    const localY = rho * a * kappa * Math.sin(v);
    return out.set(localR * Math.cos(u), localY, localR * Math.sin(u));
  }

  // Stellarator / Helical shaping
  const axisAmp = mode === "stellarator" ? 0.15 * twist : 0.08 * twist;
  const rAxis = R0 + axisAmp * Math.cos(N * u);
  const yAxis = axisAmp * 0.85 * Math.sin(N * u);

  // Rotating elliptical + bean/triangular cross-section harmonics (seamless for all integer N)
  const aBar = a * (1.02 + 0.04 * Math.cos(N * u));
  const ellip = a * 0.34 * twist;
  const bean = (mode === "stellarator" ? 0.15 : 0.06) * a * twist;

  const dR =
    rho *
    (aBar * Math.cos(v) +
      ellip * Math.cos(N * u - v) +
      bean * Math.cos(N * u - 2 * v));
  const dY =
    rho *
    (aBar * Math.sin(v) +
      ellip * Math.sin(N * u - v) -
      bean * Math.sin(N * u - 2 * v));

  const R = rAxis + dR;
  const Y = yAxis + dY;
  return out.set(R * Math.cos(u), Y, R * Math.sin(u));
}

function createPlasmaSurfaceGeometry(
  rho: number,
  cfg: GeometryConfig,
  uSegs: number,
  vSegs: number
): THREE.BufferGeometry {
  const uMax = cfg.cutaway ? TWO_PI * 0.82 : TWO_PI;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const tmp = new THREE.Vector3();

  for (let i = 0; i <= uSegs; i++) {
    const fracU = i / uSegs;
    const u = fracU * uMax;
    for (let j = 0; j <= vSegs; j++) {
      const fracV = j / vSegs;
      const v = fracV * TWO_PI;
      confinementPoint(u, v, rho, cfg, tmp);
      positions.push(tmp.x, tmp.y, tmp.z);
      uvs.push(fracU * (cfg.cutaway ? 0.82 : 1.0), fracV);
    }
  }

  for (let i = 0; i < uSegs; i++) {
    for (let j = 0; j < vSegs; j++) {
      const a = i * (vSegs + 1) + j;
      const b = (i + 1) * (vSegs + 1) + j;
      const c = (i + 1) * (vSegs + 1) + j + 1;
      const d = i * (vSegs + 1) + j + 1;
      indices.push(a, b, d, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Builds nested Poincaré flux-surface cross-section rings at the two cutaway faces
 * so visitors can clearly see the bean/triangular (or D-shaped) magnetic surfaces.
 */
function createCutawayCrossSection(cfg: GeometryConfig): THREE.Group {
  const group = new THREE.Group();
  if (!cfg.cutaway) return group;

  const cutAngles = [0, TWO_PI * 0.82];
  const rhos = [0.22, 0.44, 0.68, 0.88, 1.0];
  const colors = ["#ffffff", "#88f4ff", "#ff6ee7", "#a95cff", "#6138ff"];

  cutAngles.forEach((uCut) => {
    // Semi-transparent glowing cap disc
    const capPositions: number[] = [];
    const capUvs: number[] = [];
    const capIndices: number[] = [];
    const rSteps = 6;
    const vSteps = 48;
    const tmp = new THREE.Vector3();

    for (let ri = 0; ri <= rSteps; ri++) {
      const rho = ri / rSteps;
      for (let vi = 0; vi <= vSteps; vi++) {
        const v = (vi / vSteps) * TWO_PI;
        confinementPoint(uCut, v, rho, cfg, tmp);
        capPositions.push(tmp.x, tmp.y, tmp.z);
        capUvs.push(rho, vi / vSteps);
      }
    }
    for (let ri = 0; ri < rSteps; ri++) {
      for (let vi = 0; vi < vSteps; vi++) {
        const a = ri * (vSteps + 1) + vi;
        const b = (ri + 1) * (vSteps + 1) + vi;
        const c = (ri + 1) * (vSteps + 1) + vi + 1;
        const d = ri * (vSteps + 1) + vi + 1;
        capIndices.push(a, b, d, b, c, d);
      }
    }
    const capGeo = new THREE.BufferGeometry();
    capGeo.setIndex(capIndices);
    capGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(capPositions, 3)
    );
    capGeo.setAttribute("uv", new THREE.Float32BufferAttribute(capUvs, 2));

    const capMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        void main() {
          float rho = vUv.x;
          vec3 core = vec3(0.85, 0.97, 1.0);
          vec3 mid = vec3(1.0, 0.35, 0.82);
          vec3 edge = vec3(0.32, 0.14, 0.85);
          vec3 col = rho < 0.5
            ? mix(core, mid, rho * 2.0)
            : mix(mid, edge, (rho - 0.5) * 2.0);
          float alpha = (1.0 - rho * 0.55) * 0.34;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    group.add(new THREE.Mesh(capGeo, capMat));

    // Crisp concentric magnetic flux contours
    rhos.forEach((rho, idx) => {
      const pts: THREE.Vector3[] = [];
      for (let vi = 0; vi <= 64; vi++) {
        pts.push(confinementPoint(uCut, (vi / 64) * TWO_PI, rho, cfg));
      }
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const lineMat = new THREE.LineBasicMaterial({
        color: colors[idx],
        transparent: true,
        opacity: idx === 0 ? 0.95 : 0.72,
      });
      group.add(new THREE.Line(lineGeo, lineMat));
    });
  });

  return group;
}

function buildCoilGeometries(cfg: GeometryConfig, isMobile: boolean): {
  primary: THREE.BufferGeometry[];
  secondary: THREE.BufferGeometry[];
} {
  const primary: THREE.BufferGeometry[] = [];
  const secondary: THREE.BufferGeometry[] = [];
  const { mode, twist, fieldPeriods: N, majorRadius: R0, minorRadius: a } = cfg;

  if (mode === "stellarator") {
    // 20 3D non-planar modular coils (4 per period for N = 5) encircling the plasma
    const numCoils = N * 4;
    const tubularSegs = isMobile ? 44 : 60;
    const radialSegs = isMobile ? 7 : 10;

    for (let k = 0; k < numCoils; k++) {
      const u0 = (k / numCoils) * TWO_PI;
      // Leave an opening over the cutaway sector so cross-section is unobstructed
      if (cfg.cutaway && u0 > TWO_PI * 0.835 && u0 < TWO_PI * 0.985) continue;

      const pts: THREE.Vector3[] = [];
      const samples = 48;
      for (let j = 0; j < samples; j++) {
        const v = (j / samples) * TWO_PI;
        // Authentic 3D non-planar toroidal excursion of W7-X modular coils
        const warp =
          0.16 *
          twist *
          (0.65 * Math.sin(N * u0) * Math.cos(v) +
            0.45 * Math.cos(N * u0) * Math.sin(2 * v) -
            0.25 * Math.sin(N * u0 - v));
        const uLocal = u0 + warp;
        pts.push(confinementPoint(uLocal, v, 1.72, cfg));
      }
      const curve = new THREE.CatmullRomCurve3(pts, true, "catmullrom", 0.5);
      const tube = new THREE.TubeGeometry(curve, tubularSegs, 0.052, radialSegs, true);
      if (k % 2 === 0) primary.push(tube);
      else secondary.push(tube);
    }
  } else if (mode === "helical") {
    // Continuous LHD-style helical windings + outer poloidal vertical-field rings
    const numHelices = 2;
    const tubularSegs = isMobile ? 180 : 260;
    const radialSegs = isMobile ? 7 : 10;

    for (let h = 0; h < numHelices; h++) {
      const phase = (h / numHelices) * TWO_PI;
      const pts: THREE.Vector3[] = [];
      const steps = 220;
      for (let i = 0; i < steps; i++) {
        const u = (i / steps) * TWO_PI;
        const v = phase + N * u * 0.5;
        // Ensure smooth closure for odd N by using N*u when N is odd
        const vClosed = N % 2 === 0 ? v : phase + N * u;
        pts.push(confinementPoint(u, vClosed, 1.78, cfg));
      }
      const curve = new THREE.CatmullRomCurve3(pts, true, "catmullrom", 0.4);
      primary.push(new THREE.TubeGeometry(curve, tubularSegs, 0.075, radialSegs, true));
    }

    // Upper and lower poloidal field coils
    const pfOffsets = [
      { r: R0 + 1.25, y: 0.95 },
      { r: R0 + 1.25, y: -0.95 },
      { r: R0 - 0.85, y: 1.05 },
      { r: R0 - 0.85, y: -1.05 },
    ];
    pfOffsets.forEach(({ r, y }) => {
      const torus = new THREE.TorusGeometry(r, 0.045, 8, isMobile ? 72 : 110);
      torus.rotateX(Math.PI / 2);
      torus.translate(0, y, 0);
      secondary.push(torus);
    });
  } else {
    // Tokamak: 16 planar D-shaped TF coils + central solenoid + PF coils
    const numTF = 16;
    const tubularSegs = isMobile ? 40 : 54;
    const radialSegs = isMobile ? 7 : 9;

    for (let k = 0; k < numTF; k++) {
      const u0 = (k / numTF) * TWO_PI;
      if (cfg.cutaway && u0 > TWO_PI * 0.83 && u0 < TWO_PI * 0.98) continue;

      const pts: THREE.Vector3[] = [];
      for (let j = 0; j < 44; j++) {
        const v = (j / 44) * TWO_PI;
        const kappa = 1.62 + 0.16 * twist;
        const delta = 0.42;
        const r = R0 + 1.78 * a * Math.cos(v + delta * Math.sin(v));
        const y = 1.78 * a * kappa * Math.sin(v);
        pts.push(new THREE.Vector3(r * Math.cos(u0), y, r * Math.sin(u0)));
      }
      const curve = new THREE.CatmullRomCurve3(pts, true);
      primary.push(new THREE.TubeGeometry(curve, tubularSegs, 0.055, radialSegs, true));
    }

    // Central solenoid column + poloidal field rings
    const solenoid = new THREE.CylinderGeometry(0.58, 0.58, 2.55, 24, 1, false);
    secondary.push(solenoid);

    [
      { r: R0 + 1.35, y: 1.05 },
      { r: R0 + 1.35, y: -1.05 },
      { r: R0 + 0.4, y: 1.65 },
      { r: R0 + 0.4, y: -1.65 },
    ].forEach(({ r, y }) => {
      const ring = new THREE.TorusGeometry(r, 0.048, 8, isMobile ? 72 : 110);
      ring.rotateX(Math.PI / 2);
      ring.translate(0, y, 0);
      secondary.push(ring);
    });
  }

  return { primary, secondary };
}

function createPlasmaShaderMaterial(isCore: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uTemp: { value: 1.15 },
      uIota: { value: 1.0 },
      uIsCore: { value: isCore ? 1.0 : 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uTemp;
      uniform float uIota;
      uniform float uIsCore;

      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        float ndotv = clamp(abs(dot(normalize(vNormalW), normalize(vViewDir))), 0.0, 1.0);
        float fresnel = pow(max(1.0 - ndotv, 0.0), 1.85);

        // Field-aligned helical plasma filaments flowing smoothly along magnetic coordinates
        float uCoord = vUv.x * 6.2831853;
        float vCoord = vUv.y * 6.2831853;
        float helical = vCoord - uCoord * (1.2 + uIota * 1.4);

        float flowSpeed = 0.55 + uTemp * 0.45;
        float bands = 0.5 + 0.5 * sin(helical * 5.0 - uTime * 2.4 * flowSpeed);
        float micro = noise(vec2(cos(helical * 2.0) * 3.0 + uTime * 0.35, sin(uCoord * 3.0) * 3.0 - uTime * 0.4));
        float filament = mix(0.62, 1.35, bands * 0.65 + micro * 0.35);

        // Temperature-driven fusion plasma colormap (cool violet -> magenta -> amber/cyan-white)
        float tNorm = clamp((uTemp - 0.3) / 1.7, 0.0, 1.0);
        vec3 coolEdge = vec3(0.32, 0.10, 0.95);
        vec3 warmMid = mix(vec3(0.95, 0.18, 0.72), vec3(1.0, 0.52, 0.25), tNorm * 0.65);
        vec3 hotCore = mix(vec3(1.0, 0.85, 0.55), vec3(0.75, 0.96, 1.0), tNorm);

        vec3 col;
        float alpha;
        if (uIsCore > 0.5) {
          col = mix(warmMid, hotCore, 0.50 + 0.45 * bands);
          alpha = (0.12 + 0.18 * ndotv + 0.10 * fresnel) * (0.50 + 0.35 * uTemp);
        } else {
          col = mix(coolEdge, warmMid, clamp(0.32 + 0.45 * filament + tNorm * 0.22, 0.0, 1.0));
          col = mix(col, hotCore, fresnel * (0.24 + 0.30 * tNorm));
          alpha = (0.09 + 0.42 * fresnel) * filament * (0.36 + 0.26 * uTemp);
        }

        gl_FragColor = vec4(col * (0.72 + 0.30 * uTemp), clamp(alpha, 0.0, 0.78));
      }
    `,
  });
}

function createSoftDotTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(180,245,255,0.75)");
  g.addColorStop(1.0, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

const Stellarator = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<number>(0);

  const [supported, setSupported] = useState(true);
  const [mode, setMode] = useState<ConfinementMode>("stellarator");
  const [twist, setTwist] = useState(0.95);
  const [temperature, setTemperature] = useState(1.15);
  const [showCoils, setShowCoils] = useState(true);
  const [showFieldLines, setShowFieldLines] = useState(true);
  const [showParticles, setShowParticles] = useState(true);
  const [cutaway, setCutaway] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);
  const [paused, setPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [infoOpen, setInfoOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );

  const paramsRef = useRef({
    mode,
    twist,
    temperature,
    showCoils,
    showFieldLines,
    showParticles,
    cutaway,
    autoRotate,
    paused,
  });

  useEffect(() => {
    paramsRef.current = {
      mode,
      twist,
      temperature,
      showCoils,
      showFieldLines,
      showParticles,
      cutaway,
      autoRotate,
      paused,
    };
  }, [
    mode,
    twist,
    temperature,
    showCoils,
    showFieldLines,
    showParticles,
    cutaway,
    autoRotate,
    paused,
  ]);

  const resetCameraFnRef = useRef<(() => void) | null>(null);

  const resetView = useCallback(() => {
    setMode("stellarator");
    setTwist(0.95);
    setTemperature(1.15);
    setShowCoils(true);
    setShowFieldLines(true);
    setShowParticles(true);
    setCutaway(false);
    setAutoRotate(true);
    setPaused(false);
    resetCameraFnRef.current?.();
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const isMobile =
      window.innerWidth < 768 ||
      /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isMobile,
        alpha: false,
        powerPreference: "high-performance",
      });
    } catch {
      setSupported(false);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#070b14");

    const camera = new THREE.PerspectiveCamera(
      45,
      Math.max(1, mount.clientWidth) / Math.max(1, mount.clientHeight),
      0.05,
      150
    );
    const camScale = mount.clientWidth < mount.clientHeight ? 1.42 : 1.0;
    camera.position.set(5.6 * camScale, 3.6 * camScale, 5.8 * camScale);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 3.6;
    controls.maxDistance = 16.5;
    controls.target.set(0, 0, 0);

    resetCameraFnRef.current = () => {
      const s = mount.clientWidth < mount.clientHeight ? 1.42 : 1.0;
      camera.position.set(5.6 * s, 3.6 * s, 5.8 * s);
      controls.target.set(0, 0, 0);
      controls.update();
    };

    const root = new THREE.Group();
    scene.add(root);

    // Balanced studio lighting for superconducting coils
    scene.add(new THREE.AmbientLight("#b8c8e8", 0.35));
    const keyLight = new THREE.DirectionalLight("#e0f2ff", 2.4);
    keyLight.position.set(6, 7, 5);
    scene.add(keyLight);

    const magentaFill = new THREE.PointLight("#ff4ce8", 2.2, 20);
    magentaFill.position.set(-5, -2.5, -4);
    scene.add(magentaFill);

    const warmRim = new THREE.PointLight("#ffb347", 1.8, 22);
    warmRim.position.set(0, 4.5, -6);
    scene.add(warmRim);

    const majorRadius = 2.25;
    const minorRadius = 0.48;

    const getConfig = (): GeometryConfig => ({
      mode: paramsRef.current.mode,
      majorRadius,
      minorRadius,
      twist: paramsRef.current.twist,
      fieldPeriods: FIELD_PERIODS,
      cutaway: paramsRef.current.cutaway,
    });

    // Shared materials (created once, properly disposed on unmount -> zero leaks!)
    const plasmaOuterMat = createPlasmaShaderMaterial(false);
    const plasmaCoreMat = createPlasmaShaderMaterial(true);

    const coilMatPrimary = new THREE.MeshStandardMaterial({
      color: "#e8be66",
      emissive: "#573c08",
      emissiveIntensity: 0.45,
      roughness: 0.28,
      metalness: 0.86,
    });

    const coilMatSecondary = new THREE.MeshStandardMaterial({
      color: "#b7c4db",
      emissive: "#232c40",
      emissiveIntensity: 0.38,
      roughness: 0.24,
      metalness: 0.88,
    });

    const fieldLineMaterials = [
      new THREE.LineBasicMaterial({
        color: "#ffe98c",
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      new THREE.LineBasicMaterial({
        color: "#6eeeff",
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      new THREE.LineBasicMaterial({
        color: "#ff7be8",
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    ];

    const plasmaGroup = new THREE.Group();
    const coilGroup = new THREE.Group();
    const fieldGroup = new THREE.Group();
    const cutawayGroup = new THREE.Group();
    root.add(plasmaGroup, cutawayGroup, coilGroup, fieldGroup);

    // Subtle structural cryostat base rings
    const baseRingMat = new THREE.MeshStandardMaterial({
      color: "#141a26",
      roughness: 0.4,
      metalness: 0.78,
    });
    const baseRingA = new THREE.Mesh(
      new THREE.TorusGeometry(3.45, 0.028, 10, 120),
      baseRingMat
    );
    baseRingA.rotation.x = Math.PI / 2;
    baseRingA.position.y = -1.35;
    root.add(baseRingA);

    const baseRingB = new THREE.Mesh(
      new THREE.TorusGeometry(3.65, 0.02, 8, 120),
      baseRingMat
    );
    baseRingB.rotation.x = Math.PI / 2;
    baseRingB.position.y = -1.42;
    root.add(baseRingB);

    const uSegs = isMobile ? 110 : 165;
    const vSegs = isMobile ? 28 : 40;

    const plasmaOuter = new THREE.Mesh(
      createPlasmaSurfaceGeometry(1.0, getConfig(), uSegs, vSegs),
      plasmaOuterMat
    );
    const plasmaCore = new THREE.Mesh(
      createPlasmaSurfaceGeometry(0.46, getConfig(), Math.floor(uSegs * 0.7), Math.floor(vSegs * 0.6)),
      plasmaCoreMat
    );
    plasmaGroup.add(plasmaOuter, plasmaCore);

    const disposeGroupGeometries = (group: THREE.Group, disposeMats = false) => {
      while (group.children.length) {
        const child = group.children.pop();
        if (!child) continue;
        child.traverse((obj) => {
          const anyObj = obj as THREE.Mesh | THREE.Line;
          if (anyObj.geometry) anyObj.geometry.dispose();
          if (disposeMats && anyObj.material) {
            if (Array.isArray(anyObj.material)) {
              anyObj.material.forEach((m) => m.dispose());
            } else {
              anyObj.material.dispose();
            }
          }
        });
      }
    };

    const rebuildGeometry = () => {
      const cfg = getConfig();

      // Update outer & inner flux surfaces
      plasmaOuter.geometry.dispose();
      plasmaOuter.geometry = createPlasmaSurfaceGeometry(1.0, cfg, uSegs, vSegs);
      plasmaCore.geometry.dispose();
      plasmaCore.geometry = createPlasmaSurfaceGeometry(
        0.46,
        cfg,
        Math.floor(uSegs * 0.7),
        Math.floor(vSegs * 0.6)
      );

      // Cutaway flux-surface caps
      disposeGroupGeometries(cutawayGroup, true);
      if (cfg.cutaway) {
        cutawayGroup.add(createCutawayCrossSection(cfg));
      }

      // Rebuild coils (reusing shared coil materials)
      disposeGroupGeometries(coilGroup, false);
      const { primary, secondary } = buildCoilGeometries(cfg, isMobile);
      primary.forEach((geo) => coilGroup.add(new THREE.Mesh(geo, coilMatPrimary)));
      secondary.forEach((geo) =>
        coilGroup.add(new THREE.Mesh(geo, coilMatSecondary))
      );

      // Rebuild helical magnetic field lines (crisp single-draw lines instead of heavy tubes)
      disposeGroupGeometries(fieldGroup, false);
      const numLines = 15;
      const lineSteps = isMobile ? 220 : 320;
      const iota = cfg.mode === "tokamak" ? 0.32 + 0.25 * cfg.twist : 0.85 + 0.9 * cfg.twist;

      for (let i = 0; i < numLines; i++) {
        const v0 = (i / numLines) * TWO_PI;
        const rho = 0.56 + 0.36 * ((i % 3) / 2);
        const pts: THREE.Vector3[] = [];
        const maxTurns = cfg.cutaway ? 0.82 : 2.0;
        for (let s = 0; s <= lineSteps; s++) {
          const u = (s / lineSteps) * TWO_PI * maxTurns;
          const v = v0 + iota * u + 0.16 * Math.sin(FIELD_PERIODS * u);
          pts.push(confinementPoint(u, v, rho, cfg));
        }
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        fieldGroup.add(new THREE.Line(geo, fieldLineMaterials[i % fieldLineMaterials.length]));
      }
    };

    rebuildGeometry();

    // GPU-friendly charged particle ensemble (ions + alpha particles executing Larmor gyromotion)
    const particleCount = isMobile ? 160 : 280;
    const particlePositions = new Float32Array(particleCount * 3);
    const particleColors = new Float32Array(particleCount * 3);

    interface ParticleMeta {
      u0: number;
      v0: number;
      rho: number;
      speed: number;
      gyroRadius: number;
      gyroFreq: number;
      gyroPhase: number;
      dir: number;
    }

    const particles: ParticleMeta[] = [];
    const colIon = new THREE.Color("#7df6ff");
    const colAlpha = new THREE.Color("#ffd96b");
    const colHot = new THREE.Color("#ff80f0");

    for (let i = 0; i < particleCount; i++) {
      const isAlpha = i % 5 === 0;
      const isEdge = i % 3 === 0;
      const c = isAlpha ? colAlpha : isEdge ? colHot : colIon;
      particleColors[i * 3] = c.r;
      particleColors[i * 3 + 1] = c.g;
      particleColors[i * 3 + 2] = c.b;

      particles.push({
        u0: Math.random() * TWO_PI,
        v0: Math.random() * TWO_PI,
        rho: isAlpha ? 0.25 + Math.random() * 0.45 : 0.35 + Math.random() * 0.62,
        speed: (0.28 + Math.random() * 0.48) * (isAlpha ? 1.35 : 1.0),
        gyroRadius: isAlpha ? 0.055 : 0.028,
        gyroFreq: isAlpha ? 14.0 : 24.0,
        gyroPhase: Math.random() * TWO_PI,
        dir: i % 2 === 0 ? 1 : -1,
      });
    }

    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(particlePositions, 3)
    );
    particleGeo.setAttribute(
      "color",
      new THREE.BufferAttribute(particleColors, 3)
    );

    const dotTexture = createSoftDotTexture();
    const particleMat = new THREE.PointsMaterial({
      size: isMobile ? 0.14 : 0.12,
      map: dotTexture,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });

    const particlePoints = new THREE.Points(particleGeo, particleMat);
    root.add(particlePoints);

    // Track geometry-affecting params to rebuild only when needed
    let lastMode = paramsRef.current.mode;
    let lastTwist = paramsRef.current.twist;
    let lastCutaway = paramsRef.current.cutaway;

    const resize = () => {
      const w = Math.max(1, mount.clientWidth);
      const h = Math.max(1, mount.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    const ro = new ResizeObserver(resize);
    ro.observe(mount);
    window.addEventListener("resize", resize);
    resize();

    let simTime = 0;
    let lastNow = performance.now();
    const pCenter = new THREE.Vector3();
    const pAhead = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const normalA = new THREE.Vector3();
    const normalB = new THREE.Vector3();
    const upRef = new THREE.Vector3(0, 1, 0);

    const render = (now: number) => {
      animRef.current = requestAnimationFrame(render);
      if (document.hidden) {
        lastNow = now;
        return;
      }

      const dtSec = Math.min((now - lastNow) / 1000, 0.05);
      lastNow = now;

      const p = paramsRef.current;

      if (
        p.mode !== lastMode ||
        Math.abs(p.twist - lastTwist) > 0.015 ||
        p.cutaway !== lastCutaway
      ) {
        rebuildGeometry();
        lastMode = p.mode;
        lastTwist = p.twist;
        lastCutaway = p.cutaway;
      }

      if (!p.paused) {
        simTime += dtSec;
        if (p.autoRotate) {
          root.rotation.y += dtSec * 0.14;
        }
      }

      // Update plasma shader uniforms (pure GPU, zero CPU mesh work!)
      const iota = p.mode === "tokamak" ? 0.32 + 0.25 * p.twist : 0.85 + 0.9 * p.twist;
      plasmaOuterMat.uniforms.uTime.value = simTime;
      plasmaOuterMat.uniforms.uTemp.value = p.temperature;
      plasmaOuterMat.uniforms.uIota.value = iota;

      plasmaCoreMat.uniforms.uTime.value = simTime;
      plasmaCoreMat.uniforms.uTemp.value = p.temperature;
      plasmaCoreMat.uniforms.uIota.value = iota;

      coilGroup.visible = p.showCoils;
      fieldGroup.visible = p.showFieldLines;
      particlePoints.visible = p.showParticles;

      // Subtle breathing on field line brightness
      fieldLineMaterials.forEach((mat, i) => {
        mat.opacity = 0.45 + 0.3 * Math.sin(simTime * 1.6 + i * 1.3) ** 2;
      });

      // Update charged particles with helical guiding-center motion + Larmor gyration
      if (p.showParticles) {
        const cfg = getConfig();
        const posArr = particleGeo.attributes.position.array as Float32Array;
        const speedScale = 0.55 + 0.75 * p.temperature;
        const maxU = p.cutaway ? TWO_PI * 0.81 : TWO_PI;

        for (let i = 0; i < particleCount; i++) {
          const pm = particles[i];
          const rawU = pm.u0 + simTime * pm.speed * speedScale * pm.dir;
          const u = ((rawU % maxU) + maxU) % maxU;
          const v = pm.v0 + iota * u;

          confinementPoint(u, v, pm.rho, cfg, pCenter);
          confinementPoint(u + 0.02, v + iota * 0.02, pm.rho, cfg, pAhead);

          // Construct orthonormal frame perpendicular to B for Larmor gyration
          tangent.subVectors(pAhead, pCenter).normalize();
          normalA.crossVectors(tangent, upRef);
          if (normalA.lengthSq() < 1e-4) normalA.set(1, 0, 0);
          else normalA.normalize();
          normalB.crossVectors(tangent, normalA).normalize();

          const gAngle = simTime * pm.gyroFreq * speedScale + pm.gyroPhase;
          const gr = pm.gyroRadius * (0.7 + 0.35 * p.temperature);
          const cg = Math.cos(gAngle) * gr;
          const sg = Math.sin(gAngle) * gr;

          posArr[i * 3] = pCenter.x + normalA.x * cg + normalB.x * sg;
          posArr[i * 3 + 1] = pCenter.y + normalA.y * cg + normalB.y * sg;
          posArr[i * 3 + 2] = pCenter.z + normalA.z * cg + normalB.z * sg;
        }
        particleGeo.attributes.position.needsUpdate = true;
      }

      controls.update();
      renderer.render(scene, camera);
    };

    animRef.current = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animRef.current);
      ro.disconnect();
      window.removeEventListener("resize", resize);
      controls.dispose();

      disposeGroupGeometries(cutawayGroup, true);
      disposeGroupGeometries(coilGroup, false);
      disposeGroupGeometries(fieldGroup, false);

      plasmaOuter.geometry.dispose();
      plasmaCore.geometry.dispose();
      plasmaOuterMat.dispose();
      plasmaCoreMat.dispose();
      coilMatPrimary.dispose();
      coilMatSecondary.dispose();
      fieldLineMaterials.forEach((m) => m.dispose());
      baseRingA.geometry.dispose();
      baseRingB.geometry.dispose();
      baseRingMat.dispose();
      particleGeo.dispose();
      particleMat.dispose();
      dotTexture.dispose();

      renderer.dispose();
      if (mount.contains(renderer.domElement)) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Derived educational plasma telemetry
  const coreTempMK = Math.round(55 + temperature * 85); // 80–225 million K
  const iotaValue =
    mode === "tokamak" ? 0.32 + 0.25 * twist : 0.85 + 0.9 * twist;
  const q95 = 1 / Math.max(iotaValue, 0.15);

  if (!supported) {
    return (
      <div className="flex items-center justify-center w-full h-[78vh] min-h-[460px] bg-black text-white/60">
        <div className="text-center space-y-4 px-6">
          <p className="text-xl font-serif text-white">WebGL is not available</p>
          <p className="text-sm">This visualization requires a GPU-enabled browser.</p>
          <Link
            to="/"
            className="inline-block text-xs text-white/40 hover:text-white/80 transition-colors"
          >
            ← Back to home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`relative w-full overflow-hidden bg-[#070b14] select-none ${
        isFullscreen ? "h-screen max-h-none" : "h-[80vh] min-h-[480px] max-h-[85vh]"
      }`}
    >
      <div
        ref={mountRef}
        className="absolute inset-0 touch-none cursor-grab active:cursor-grabbing"
      />

      {/* Top Navigation & Header */}
      <Link
        to="/interactive-plasma"
        className="absolute top-3.5 left-11 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/50 backdrop-blur-md border border-white/10 text-white/65 hover:text-white hover:border-white/25 text-[11px] tracking-wider uppercase transition-colors z-20"
      >
        <ArrowLeft size={13} />
        Back
      </Link>

      <div className="hidden sm:flex items-center gap-2 absolute top-3.5 left-1/2 -translate-x-1/2 bg-black/55 border border-white/10 backdrop-blur-md rounded-full px-4 py-1.5 text-white/75 text-[11px] tracking-wide z-20 whitespace-nowrap">
        <span>Magnetic Confinement</span>
        <span className="text-white/25">·</span>
        <span className="text-fuchsia-300/90 capitalize">{mode}</span>
      </div>

      {/* Top-Right Quick Actions */}
      <div className="absolute top-3.5 right-3.5 flex items-center gap-1.5 z-20">
        <button
          onClick={() => setPaused((v) => !v)}
          title={paused ? "Resume simulation" : "Pause simulation"}
          className="p-2 rounded-lg bg-black/55 border border-white/10 backdrop-blur-md text-white/70 hover:text-white hover:border-white/25 transition-colors"
        >
          {paused ? <Play size={14} /> : <Pause size={14} />}
        </button>
        <button
          onClick={resetView}
          title="Reset view"
          className="p-2 rounded-lg bg-black/55 border border-white/10 backdrop-blur-md text-white/70 hover:text-white hover:border-white/25 transition-colors"
        >
          <RotateCcw size={14} />
        </button>
        <button
          onClick={() => setInfoOpen((v) => !v)}
          title="Physics notes"
          className={`p-2 rounded-lg border backdrop-blur-md transition-colors ${
            infoOpen
              ? "bg-white/15 border-white/25 text-white"
              : "bg-black/55 border-white/10 text-white/70 hover:text-white"
          }`}
        >
          <Info size={14} />
        </button>
        <button
          onClick={toggleFullscreen}
          title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          className="p-2 rounded-lg bg-black/55 border border-white/10 backdrop-blur-md text-white/70 hover:text-white hover:border-white/25 transition-colors"
        >
          {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>

      {/* Collapsible Controls Panel */}
      {!panelOpen ? (
        <button
          onClick={() => setPanelOpen(true)}
          className="absolute top-14 left-3.5 flex items-center gap-2 px-3 py-2 rounded-xl bg-black/65 border border-white/15 backdrop-blur-md text-white/85 hover:text-white text-xs z-20 transition-colors"
        >
          <SlidersHorizontal size={13} />
          <span>Controls</span>
        </button>
      ) : (
        <div className="absolute top-14 left-3.5 bg-black/70 border border-white/15 backdrop-blur-md rounded-2xl p-4 space-y-3 text-white/80 text-xs z-20 w-[248px] max-h-[calc(100%-5rem)] overflow-y-auto shadow-2xl">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-serif text-white tracking-wide">
              Fusion Plasma
            </h3>
            <button
              onClick={() => setPanelOpen(false)}
              aria-label="Collapse controls"
              className="text-white/45 hover:text-white transition-colors p-0.5"
            >
              <X size={14} />
            </button>
          </div>

          {/* Confinement Geometry Selector */}
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                { id: "stellarator", label: "W7-X" },
                { id: "helical", label: "Helical" },
                { id: "tokamak", label: "Tokamak" },
              ] as { id: ConfinementMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                onClick={() => setMode(opt.id)}
                className={`px-1.5 py-1.5 rounded-lg text-[10px] tracking-wide border transition-colors ${
                  mode === opt.id
                    ? "bg-fuchsia-500/25 border-fuchsia-400/50 text-fuchsia-100"
                    : "bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="h-px bg-white/10" />

          <label className="flex items-center justify-between gap-2">
            <span className="text-white/70">
              {mode === "tokamak" ? "Shaping" : "3D Twist"}
            </span>
            <input
              type="range"
              min="0.25"
              max="1.45"
              step="0.02"
              value={twist}
              onChange={(e) => setTwist(parseFloat(e.target.value))}
              className="w-24 accent-fuchsia-400"
            />
            <span className="w-10 text-right tabular-nums text-[11px]">
              {twist.toFixed(2)}
            </span>
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="text-white/70">Core Temp</span>
            <input
              type="range"
              min="0.3"
              max="2.0"
              step="0.05"
              value={temperature}
              onChange={(e) => setTemperature(parseFloat(e.target.value))}
              className="w-24 accent-fuchsia-400"
            />
            <span className="w-10 text-right tabular-nums text-[11px]">
              {coreTempMK}M
            </span>
          </label>

          <div className="h-px bg-white/10" />

          <div className="space-y-2">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Superconducting coils</span>
              <input
                type="checkbox"
                checked={showCoils}
                onChange={(e) => setShowCoils(e.target.checked)}
                className="accent-fuchsia-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Magnetic field lines</span>
              <input
                type="checkbox"
                checked={showFieldLines}
                onChange={(e) => setShowFieldLines(e.target.checked)}
                className="accent-fuchsia-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Ions &amp; Larmor orbits</span>
              <input
                type="checkbox"
                checked={showParticles}
                onChange={(e) => setShowParticles(e.target.checked)}
                className="accent-fuchsia-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Flux-surface cutaway</span>
              <input
                type="checkbox"
                checked={cutaway}
                onChange={(e) => setCutaway(e.target.checked)}
                className="accent-fuchsia-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Auto-rotate</span>
              <input
                type="checkbox"
                checked={autoRotate}
                onChange={(e) => setAutoRotate(e.target.checked)}
                className="accent-fuchsia-400"
              />
            </label>
          </div>

          <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2 text-[10px] space-y-1 text-white/60 tabular-nums">
            <div className="flex justify-between">
              <span>Core Temperature</span>
              <span className="text-white/85">{coreTempMK} million K</span>
            </div>
            <div className="flex justify-between">
              <span>{mode === "tokamak" ? "Safety Factor (q)" : "Rotational Transform (ι)"}</span>
              <span className="text-white/85">
                {mode === "tokamak" ? q95.toFixed(2) : iotaValue.toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Symmetry</span>
              <span className="text-white/85">
                {mode === "tokamak" ? "Axisymmetric" : `${FIELD_PERIODS} Field Periods`}
              </span>
            </div>
          </div>

          <p className="text-[10px] text-white/35">
            Drag to orbit · scroll / pinch to zoom
          </p>
        </div>
      )}

      {/* Physics Info Card */}
      {infoOpen && (
        <div className="absolute bottom-3.5 right-3.5 bg-black/70 border border-white/15 backdrop-blur-md rounded-2xl p-3.5 text-white/65 text-[11px] z-20 max-w-[280px] leading-relaxed shadow-2xl">
          <div className="flex items-start justify-between gap-2 mb-1">
            <span className="text-white/90 font-serif text-xs">
              {mode === "tokamak"
                ? "Tokamak Confinement"
                : mode === "helical"
                ? "Heliotron / Helical System"
                : "Wendelstein 7-X Stellarator"}
            </span>
            <button
              onClick={() => setInfoOpen(false)}
              aria-label="Close info"
              className="text-white/40 hover:text-white transition-colors"
            >
              <X size={12} />
            </button>
          </div>
          {mode === "tokamak"
            ? "A tokamak uses planar D-shaped coils plus a large toroidal plasma current induced by the central solenoid to twist field lines around nested magnetic flux surfaces."
            : mode === "helical"
            ? "A heliotron wraps continuous superconducting helical coils around the torus to generate rotational transform externally, enabling steady-state plasma confinement."
            : "A modular stellarator uses 3D non-planar coils to sculpt nested bean-to-triangular flux surfaces, confining 100M+ K fusion plasma without a disruption-prone plasma current."}
        </div>
      )}
    </div>
  );
};

export default Stellarator;
