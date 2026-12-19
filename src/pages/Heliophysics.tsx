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

type SliceMode = "meridional" | "equatorial" | "off";

/**
 * Right-handed GSM coordinates in Three.js world space:
 *  +X_GSM (toward Sun)  = (-1,  0,  0)
 *  +Y_GSM (duskward)    = ( 0,  0, +1)
 *  +Z_GSM (northward)   = ( 0, +1,  0)
 * Check: X_GSM x Y_GSM = (-1,0,0) x (0,0,1) = (0,1,0) = Z_GSM.
 */
const SUN_POS = new THREE.Vector3(-13.5, 0, 0);

function createEarthTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  const ocean = ctx.createLinearGradient(0, 0, 0, h);
  ocean.addColorStop(0.0, "#184682");
  ocean.addColorStop(0.25, "#0d3577");
  ocean.addColorStop(0.5, "#0c428f");
  ocean.addColorStop(0.75, "#0b306e");
  ocean.addColorStop(1.0, "#173d72");
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, w, h);

  // Deterministic pseudo-random generator for clean, consistent continents
  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Stylized landmass clusters
  const landColors = ["#2b7248", "#357f50", "#46894f", "#5e8c52"];
  for (let i = 0; i < 24; i++) {
    const cx = rand() * w;
    const cy = 65 + rand() * (h - 130);
    const rx = 28 + rand() * 72;
    const ry = 18 + rand() * 44;
    ctx.fillStyle = landColors[i % landColors.length];
    ctx.beginPath();
    const verts = 14;
    for (let k = 0; k <= verts; k++) {
      const a = (k / verts) * Math.PI * 2;
      const jitter = 0.62 + rand() * 0.58;
      const px = cx + Math.cos(a) * rx * jitter;
      const py = cy + Math.sin(a) * ry * jitter;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }

  // Polar ice caps
  const northIce = ctx.createLinearGradient(0, 0, 0, 48);
  northIce.addColorStop(0, "rgba(235,245,255,0.92)");
  northIce.addColorStop(1, "rgba(235,245,255,0)");
  ctx.fillStyle = northIce;
  ctx.fillRect(0, 0, w, 48);

  const southIce = ctx.createLinearGradient(0, h - 54, 0, h);
  southIce.addColorStop(0, "rgba(235,245,255,0)");
  southIce.addColorStop(1, "rgba(235,245,255,0.95)");
  ctx.fillStyle = southIce;
  ctx.fillRect(0, h - 54, w, 54);

  // Subtle cloud wisps
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  for (let i = 0; i < 65; i++) {
    const cx = rand() * w;
    const cy = 35 + rand() * (h - 70);
    const cw = 35 + rand() * 115;
    const ch = 6 + rand() * 18;
    ctx.beginPath();
    ctx.ellipse(cx, cy, cw, ch, (rand() - 0.5) * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

function createRadialGlowTexture(
  stops: [number, string][]
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  stops.forEach(([offset, color]) => g.addColorStop(offset, color));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Shue et al. (1997) magnetopause / bow shock surface of revolution around Sun-Earth line.
 * Axis along -X (sunward = theta = 0) opening toward +X (magnetotail = theta -> PI).
 */
function createShueSurfaceGeometry(
  r0: number,
  alpha: number,
  maxTheta: number,
  uSegs: number,
  vSegs: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= uSegs; i++) {
    const fracU = i / uSegs;
    const theta = fracU * maxTheta;
    const r = r0 * Math.pow(2.0 / Math.max(1.0 + Math.cos(theta), 0.14), alpha);
    const x = -r * Math.cos(theta); // sunward is -X
    const rho = r * Math.sin(theta);

    for (let j = 0; j <= vSegs; j++) {
      const fracV = j / vSegs;
      const phi = fracV * Math.PI * 2;
      const y = rho * Math.cos(phi);
      const z = rho * Math.sin(phi);
      positions.push(x, y, z);
      uvs.push(fracU, fracV);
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

  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function createBoundaryShader(colorHex: string, opacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec2 vUv;
      void main() {
        float ndv = clamp(abs(dot(normalize(vNormalW), normalize(vViewDir))), 0.0, 1.0);
        float fresnel = pow(max(1.0 - ndv, 0.0), 2.2);
        float noseBoost = 1.0 - smoothstep(0.0, 0.7, vUv.x) * 0.35;
        float tailFade = smoothstep(1.0, 0.72, vUv.x);
        float ripple = 0.88 + 0.12 * sin(vUv.x * 26.0 - uTime * 3.5);
        float alpha = (0.04 + 0.58 * fresnel) * uOpacity * noseBoost * tailFade * ripple;
        gl_FragColor = vec4(uColor * (0.9 + 0.35 * fresnel), alpha);
      }
    `,
  });
}

/**
 * GPU-accelerated synthetic magnetic-field & plasma-sheet intensity slice
 * reacting instantaneously to Solar Wind Pressure and IMF Bz.
 */
function createIntensitySliceShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uOpacity: { value: 0.76 },
      uStandoff: { value: 3.4 },
      uBzNorm: { value: -0.2 }, // -1 (southward storm) to +1 (northward quiet)
      uMode: { value: 0.0 }, // 0 = meridional (XZ), 1 = equatorial (XY)
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vLocalPos;
      void main() {
        // PlaneGeometry spans [-9, 9] x [-7, 7]
        vLocalPos = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform float uStandoff;
      uniform float uBzNorm;
      uniform float uMode;
      uniform float uTime;
      varying vec2 vLocalPos;

      // Plasma-inspired scientific colormap (deep indigo -> violet -> magenta -> amber -> yellow)
      vec3 plasmaMap(float v) {
        vec3 c0 = vec3(0.04, 0.03, 0.22);
        vec3 c1 = vec3(0.42, 0.06, 0.58);
        vec3 c2 = vec3(0.88, 0.20, 0.48);
        vec3 c3 = vec3(0.99, 0.62, 0.16);
        vec3 c4 = vec3(1.00, 0.96, 0.64);
        if (v < 0.25) return mix(c0, c1, v / 0.25);
        if (v < 0.52) return mix(c1, c2, (v - 0.25) / 0.27);
        if (v < 0.78) return mix(c2, c3, (v - 0.52) / 0.26);
        return mix(c3, c4, clamp((v - 0.78) / 0.22, 0.0, 1.0));
      }

      void main() {
        // x: sunward is negative (-X), magnetotail is positive (+X)
        float x = vLocalPos.x;
        float y = vLocalPos.y;
        float r = length(vec2(x, y));

        // Mask out Earth interior cleanly
        if (r < 0.98) discard;

        // Angle from sunward (-X) axis
        float theta = acos(clamp(-x / max(r, 1e-4), -1.0, 1.0));
        float rMP = uStandoff * pow(2.0 / max(1.0 + cos(theta), 0.16), 0.58);
        float rBS = rMP * 1.32;

        // 1) Dipole core field magnitude (~ 1/r^2 soft-log)
        float dipole = exp(-pow(max(r - 1.0, 0.0) / 1.95, 1.35)) * 0.95;

        // 2) Compressed dayside magnetosheath (between magnetopause and bow shock)
        float sheathBand = smoothstep(rMP * 0.85, rMP * 1.04, r) * smoothstep(rBS * 1.18, rBS * 0.96, r);
        float daysideMask = smoothstep(-0.25, 0.75, -x / max(r, 0.5));
        float sheath = sheathBand * daysideMask * (0.42 + 0.16 * (3.6 / uStandoff));

        // 3) Magnetotail plasma sheet / reconnection glow along +X neutral sheet
        float stormBoost = clamp(0.5 - 0.5 * uBzNorm, 0.0, 1.0);
        float tailMask = smoothstep(0.6, 3.2, x) * exp(-x * 0.11);
        float sheetWidth = uMode < 0.5 ? 0.52 : 1.75;
        float wave = 0.12 * sin(x * 1.2 - uTime * 2.2);
        float dySheet = (y - wave) / sheetWidth;
        float tailSheet = exp(-(dySheet * dySheet)) * tailMask * (0.36 + 0.34 * stormBoost);

        // 4) Ring current / Van Allen belt enhancement (especially in equatorial slice)
        float drRing = (r - 2.05) / 0.52;
        float ringCurrent = exp(-(drRing * drRing)) * (uMode > 0.5 ? 0.42 : 0.18) * (0.7 + 0.5 * stormBoost);

        // Subtle boundary edge lines on slice for scientific clarity
        float dMP = (r - rMP) / 0.09;
        float dBS = (r - rBS) / 0.11;
        float mpLine = exp(-(dMP * dMP)) * 0.24 * smoothstep(8.2, 4.0, x);
        float bsLine = exp(-(dBS * dBS)) * 0.20 * smoothstep(7.5, 2.0, x);

        float val = clamp(0.06 + dipole + sheath + tailSheet + ringCurrent, 0.0, 1.0);
        vec3 col = plasmaMap(val) + vec3(0.45, 0.75, 1.0) * bsLine + vec3(0.85, 0.55, 1.0) * mpLine;

        // Smooth edge fade at borders of the slice plane
        float edgeX = smoothstep(9.0, 7.2, abs(x));
        float edgeY = smoothstep(7.0, 5.4, abs(y));
        float alpha = (0.15 + 0.78 * val + mpLine + bsLine) * uOpacity * edgeX * edgeY;

        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
      }
    `,
  });
}

function createSunShaderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vPos;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vPos = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vPos;
      varying vec3 vNormalW;
      varying vec3 vViewDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0.0, 0.0, 0.0)), hash(i + vec3(1.0, 0.0, 0.0)), f.x),
              mix(hash(i + vec3(0.0, 1.0, 0.0)), hash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
          mix(mix(hash(i + vec3(0.0, 0.0, 1.0)), hash(i + vec3(1.0, 0.0, 1.0)), f.x),
              mix(hash(i + vec3(0.0, 1.0, 1.0)), hash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
          f.z
        );
      }
      void main() {
        vec3 p = vPos * 6.5 + vec3(uTime * 0.15, -uTime * 0.1, uTime * 0.12);
        float n = 0.55 * noise3(p) + 0.30 * noise3(p * 2.1 + 4.3) + 0.15 * noise3(p * 4.2 - 2.1);
        float limb = clamp(dot(normalize(vNormalW), normalize(vViewDir)), 0.0, 1.0);
        vec3 deep = vec3(0.95, 0.28, 0.02);
        vec3 mid = vec3(1.0, 0.62, 0.10);
        vec3 bright = vec3(1.0, 0.96, 0.72);
        vec3 col = mix(deep, mid, smoothstep(0.25, 0.62, n));
        col = mix(col, bright, smoothstep(0.60, 0.92, n));
        col *= 0.68 + 0.45 * pow(max(limb, 0.001), 0.45);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

function createAtmosphereShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uSunDir: { value: SUN_POS.clone().normalize() },
    },
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        float rim = pow(clamp(1.0 + dot(normalize(vNormalW), normalize(vViewDir)), 0.0, 1.0), 2.4);
        float sunSide = 0.42 + 0.58 * smoothstep(-0.35, 0.5, dot(normalize(vNormalW), uSunDir));
        gl_FragColor = vec4(vec3(0.32, 0.70, 1.0) * sunSide, rim * 0.78);
      }
    `,
  });
}

/**
 * Computes deformed 3D magnetospheric field line vertices:
 * - Dayside lines compress inward to stay inside the Shue magnetopause standoff distance.
 * - Nightside closed lines stretch smoothly into the magnetotail.
 * - Polar cusp / lobe lines peel back into open magnetotail lobes.
 */
interface FieldLineDef {
  kind: "closed" | "openNorth" | "openSouth";
  L: number;
  azimuth: number; // 0 = sunward (-X), PI = anti-sunward (+X)
}

function buildFieldLinePoints(
  def: FieldLineDef,
  standoff: number,
  tiltRad: number,
  bzNorm: number,
  steps: number
): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  const cosTilt = Math.cos(tiltRad);
  const sinTilt = Math.sin(tiltRad);
  const storm = Math.max(0, 0.5 - 0.5 * bzNorm);

  if (def.kind === "closed") {
    // Dipole latitude runs from South (-latMax) to North (+latMax) so B points S -> N
    const latMax = Math.acos(Math.sqrt(1.0 / Math.max(def.L, 1.15)));
    const cosAz = Math.cos(def.azimuth); // +1 sunward (-X), -1 tailward (+X)
    const sinAz = Math.sin(def.azimuth);

    for (let i = 0; i <= steps; i++) {
      const s = i / steps;
      const lat = -latMax + s * 2 * latMax;
      const cLat = Math.cos(lat);
      const rDip = def.L * cLat * cLat;

      // Apply dayside compression & nightside tail stretching
      let rMod = rDip;
      if (cosAz > 0) {
        // Compress smoothly so outermost dayside shell sits cleanly inside r0
        const maxAllowed = standoff * 0.91;
        const comp = Math.min(1, maxAllowed / Math.max(def.L, 1.0));
        rMod = rDip * (1 - cosAz * (1 - comp) * cLat * cLat);
      } else {
        // Stretch anti-sunward closed lines into a tear-drop tail
        const stretch = 1 + (-cosAz) * (0.28 + 0.24 * storm) * Math.pow(cLat, 2.2) * (def.L / 3.5);
        rMod = rDip * stretch;
      }

      // Local dipole coords before tilt (sunward = -x)
      let x = -rMod * cLat * cosAz;
      let y = rMod * Math.sin(lat);
      const z = rMod * cLat * sinAz;

      // Tail equatorial pinch for stretched nightside lines
      if (x > 1.2) {
        y *= 1 - 0.16 * Math.min(1, (x - 1.2) / 5.5) * Math.pow(cLat, 2);
      }

      // Rotate around Z (Y_GSM) by dipole tilt angle (near Earth fades to horizontal in far tail)
      const tailFade = Math.exp(-Math.max(0, x) * 0.22);
      const effTilt = tiltRad * tailFade;
      const ct = Math.cos(effTilt);
      const st = Math.sin(effTilt);
      const rx = x * ct - y * st;
      const ry = x * st + y * ct;

      pts.push(new THREE.Vector3(rx, ry, z));
    }
  } else {
    // Open polar lobe / cusp field lines sweeping back into the magnetotail
    const isNorth = def.kind === "openNorth";
    const sign = isNorth ? 1 : -1;
    const footLat = (isNorth ? 1 : -1) * (1.20 - 0.08 * storm); // ~68 deg magnetic latitude
    const cosAz = Math.cos(def.azimuth);
    const sinAz = Math.sin(def.azimuth);

    const startX = -Math.cos(footLat) * cosAz;
    const startY = Math.sin(footLat);
    const startZ = Math.cos(footLat) * sinAz;

    // Apply dipole tilt to polar footprint
    const fx = startX * cosTilt - startY * sinTilt;
    const fy = startX * sinTilt + startY * cosTilt;
    const fz = startZ;

    // Curve smoothly over polar cusp then sweep anti-sunward into the tail lobe (+X)
    const apexX = -0.35 * cosAz * (standoff / 3.4);
    const apexY = sign * (2.3 + 0.55 * (standoff / 3.4));
    const apexZ = sinAz * 1.45;

    const midX = 3.6;
    const midY = sign * (1.95 + 0.45 * (standoff / 3.4) - 0.25 * storm);
    const midZ = sinAz * 2.15;

    const endX = 8.4;
    const endY = sign * (1.55 + 0.35 * (standoff / 3.4) - 0.3 * storm);
    const endZ = sinAz * 2.55;

    // Open Northern lines enter the North pole (tail -> pole); Southern exit (pole -> tail)
    const ctrl = isNorth
      ? [
          new THREE.Vector3(endX, endY, endZ),
          new THREE.Vector3(midX, midY, midZ),
          new THREE.Vector3(apexX, apexY, apexZ),
          new THREE.Vector3(fx, fy, fz),
        ]
      : [
          new THREE.Vector3(fx, fy, fz),
          new THREE.Vector3(apexX, apexY, apexZ),
          new THREE.Vector3(midX, midY, midZ),
          new THREE.Vector3(endX, endY, endZ),
        ];

    const curve = new THREE.CatmullRomCurve3(ctrl);
    for (let i = 0; i <= steps; i++) {
      pts.push(curve.getPoint(i / steps));
    }
  }

  return pts;
}

const Magnetosphere = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<number>(0);

  const [supported, setSupported] = useState(true);
  const [solarWind, setSolarWind] = useState(1.2); // dynamic pressure factor (0.5 - 2.8)
  const [imfBz, setImfBz] = useState(-3.0); // -10 nT (southward storm) to +10 nT (northward quiet)
  const [dipoleTilt, setDipoleTilt] = useState(11.5); // degrees (-23.5 to +23.5)
  const [sliceMode, setSliceMode] = useState<SliceMode>("meridional");
  const [planeOpacity, setPlaneOpacity] = useState(0.72);
  const [showFieldLines, setShowFieldLines] = useState(true);
  const [showBoundaries, setShowBoundaries] = useState(true);
  const [showSolarWind, setShowSolarWind] = useState(true);
  const [showAxes, setShowAxes] = useState(true);
  const [paused, setPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [infoOpen, setInfoOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );

  const paramsRef = useRef({
    solarWind,
    imfBz,
    dipoleTilt,
    sliceMode,
    planeOpacity,
    showFieldLines,
    showBoundaries,
    showSolarWind,
    showAxes,
    paused,
  });

  useEffect(() => {
    paramsRef.current = {
      solarWind,
      imfBz,
      dipoleTilt,
      sliceMode,
      planeOpacity,
      showFieldLines,
      showBoundaries,
      showSolarWind,
      showAxes,
      paused,
    };
  }, [
    solarWind,
    imfBz,
    dipoleTilt,
    sliceMode,
    planeOpacity,
    showFieldLines,
    showBoundaries,
    showSolarWind,
    showAxes,
    paused,
  ]);

  const resetCameraFnRef = useRef<(() => void) | null>(null);

  const resetView = useCallback(() => {
    setSolarWind(1.2);
    setImfBz(-3.0);
    setDipoleTilt(11.5);
    setSliceMode("meridional");
    setPlaneOpacity(0.72);
    setShowFieldLines(true);
    setShowBoundaries(true);
    setShowSolarWind(true);
    setShowAxes(true);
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

  // Single mount-only Three.js initialization (zero scene rebuilds or RAF leaks!)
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
    renderer.toneMappingExposure = 1.08;
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#020416");

    const camera = new THREE.PerspectiveCamera(
      44,
      Math.max(1, mount.clientWidth) / Math.max(1, mount.clientHeight),
      0.1,
      250
    );
    camera.position.set(1.8, 5.2, 13.8);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 4.5;
    controls.maxDistance = 30;
    controls.target.set(0.8, 0, 0);

    resetCameraFnRef.current = () => {
      camera.position.set(1.8, 5.2, 13.8);
      controls.target.set(0.8, 0, 0);
      controls.update();
    };

    // Lighting aligned with Sun at (-13.5, 0, 0) for authentic day/night terminator
    scene.add(new THREE.AmbientLight("#6d84b8", 0.22));
    const sunDirLight = new THREE.DirectionalLight("#fff4d4", 3.4);
    sunDirLight.position.copy(SUN_POS);
    scene.add(sunDirLight);

    const nightRim = new THREE.DirectionalLight("#3b64b8", 0.45);
    nightRim.position.set(10, 4, 6);
    scene.add(nightRim);

    // 1) Starfield as a SINGLE Points draw call (was 900 separate meshes!)
    const starCount = isMobile ? 800 : 1400;
    const starPositions = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 65 + Math.random() * 85;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const warm = Math.random() > 0.78;
      const br = 0.55 + Math.random() * 0.45;
      starColors[i * 3] = (warm ? 1.0 : 0.82) * br;
      starColors[i * 3 + 1] = (warm ? 0.90 : 0.90) * br;
      starColors[i * 3 + 2] = (warm ? 0.70 : 1.0) * br;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
    starGeo.setAttribute("color", new THREE.BufferAttribute(starColors, 3));
    const starMat = new THREE.PointsMaterial({
      size: 0.45,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      sizeAttenuation: true,
      depthWrite: false,
    });
    scene.add(new THREE.Points(starGeo, starMat));

    // 2) Earth + Atmosphere + Dynamic Auroral Ovals
    const earthTexture = createEarthTexture();
    const earthGeo = new THREE.SphereGeometry(1, isMobile ? 40 : 64, isMobile ? 40 : 64);
    const earthMat = new THREE.MeshStandardMaterial({
      map: earthTexture,
      roughness: 0.82,
      metalness: 0.04,
    });
    const earth = new THREE.Mesh(earthGeo, earthMat);
    scene.add(earth);

    const atmoGeo = new THREE.SphereGeometry(1.07, 40, 40);
    const atmoMat = createAtmosphereShader();
    const atmosphere = new THREE.Mesh(atmoGeo, atmoMat);
    scene.add(atmosphere);

    const auroraGroup = new THREE.Group();
    scene.add(auroraGroup);

    const auroraMat = new THREE.MeshBasicMaterial({
      color: "#4bffb5",
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const auroraGeo = new THREE.TorusGeometry(0.36, 0.032, 10, 64);
    const auroraNorth = new THREE.Mesh(auroraGeo, auroraMat);
    auroraNorth.position.y = 0.92;
    auroraNorth.rotation.x = Math.PI / 2;

    const auroraSouth = new THREE.Mesh(auroraGeo, auroraMat);
    auroraSouth.position.y = -0.92;
    auroraSouth.rotation.x = Math.PI / 2;

    auroraGroup.add(auroraNorth, auroraSouth);

    // 3) Animated Sun + Soft Corona Sprite at (-13.5, 0, 0) (+X_GSM)
    const sunGeo = new THREE.SphereGeometry(0.82, 36, 36);
    const sunMat = createSunShaderMaterial();
    const sun = new THREE.Mesh(sunGeo, sunMat);
    sun.position.copy(SUN_POS);
    scene.add(sun);

    const sunGlowTex = createRadialGlowTexture([
      [0.0, "rgba(255,215,110,0.75)"],
      [0.35, "rgba(255,130,30,0.32)"],
      [1.0, "rgba(255,70,0,0)"],
    ]);
    const sunGlowMat = new THREE.SpriteMaterial({
      map: sunGlowTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sunGlow = new THREE.Sprite(sunGlowMat);
    sunGlow.scale.set(3.8, 3.8, 1);
    sunGlow.position.copy(SUN_POS);
    scene.add(sunGlow);

    // 4) GPU Magnetic-Field Intensity Slice Plane + Subtle Grid
    const sliceMat = createIntensitySliceShader();
    const sliceGeo = new THREE.PlaneGeometry(18, 14, 1, 1);
    const sliceMesh = new THREE.Mesh(sliceGeo, sliceMat);
    scene.add(sliceMesh);

    const gridHelper = new THREE.GridHelper(16, 16, "#5d76b8", "#3d528a");
    const gridMaterials = Array.isArray(gridHelper.material)
      ? gridHelper.material
      : [gridHelper.material];
    gridMaterials.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.12;
    });
    scene.add(gridHelper);

    // 5) Shue Bow Shock & Magnetopause Translucent Shells
    const boundaryGroup = new THREE.Group();
    scene.add(boundaryGroup);

    const mpMat = createBoundaryShader("#a86bff", 0.44);
    const bsMat = createBoundaryShader("#5ce1ff", 0.36);

    const computeStandoff = (pSw: number) => {
      // r0 ~ P_sw^(-1/6) scaled into scene units (1 unit ~ 3 R_E)
      return 3.55 * Math.pow(Math.max(pSw, 0.35), -0.22);
    };

    const mpMesh = new THREE.Mesh(
      createShueSurfaceGeometry(computeStandoff(paramsRef.current.solarWind), 0.58, 2.38, isMobile ? 28 : 40, isMobile ? 24 : 36),
      mpMat
    );
    const bsMesh = new THREE.Mesh(
      createShueSurfaceGeometry(computeStandoff(paramsRef.current.solarWind) * 1.32, 0.62, 2.22, isMobile ? 24 : 34, isMobile ? 20 : 32),
      bsMat
    );
    boundaryGroup.add(mpMesh, bsMesh);

    // 6) Dynamic Magnetospheric Field Lines (Closed Dayside/Nightside + Open Lobes)
    const fieldGroup = new THREE.Group();
    scene.add(fieldGroup);

    const lineDefs: FieldLineDef[] = [
      // Dayside compressed closed shells
      { kind: "closed", L: 2.1, azimuth: 0 },
      { kind: "closed", L: 2.9, azimuth: 0 },
      { kind: "closed", L: 3.7, azimuth: 0 },
      { kind: "closed", L: 2.8, azimuth: Math.PI * 0.25 },
      { kind: "closed", L: 2.8, azimuth: -Math.PI * 0.25 },
      // Dawn/Dusk flank shells
      { kind: "closed", L: 2.6, azimuth: Math.PI * 0.5 },
      { kind: "closed", L: 3.6, azimuth: Math.PI * 0.5 },
      { kind: "closed", L: 2.6, azimuth: -Math.PI * 0.5 },
      { kind: "closed", L: 3.6, azimuth: -Math.PI * 0.5 },
      // Nightside stretched closed shells
      { kind: "closed", L: 2.2, azimuth: Math.PI },
      { kind: "closed", L: 3.2, azimuth: Math.PI },
      { kind: "closed", L: 4.3, azimuth: Math.PI },
      { kind: "closed", L: 3.3, azimuth: Math.PI * 0.78 },
      { kind: "closed", L: 3.3, azimuth: -Math.PI * 0.78 },
      // Open polar cusp & magnetotail lobes (North & South)
      { kind: "openNorth", L: 5, azimuth: 0.0 },
      { kind: "openNorth", L: 5, azimuth: 0.65 },
      { kind: "openNorth", L: 5, azimuth: -0.65 },
      { kind: "openSouth", L: 5, azimuth: 0.0 },
      { kind: "openSouth", L: 5, azimuth: 0.65 },
      { kind: "openSouth", L: 5, azimuth: -0.65 },
    ];

    const closedLineMat = new THREE.LineBasicMaterial({
      color: "#ffd66b",
      transparent: true,
      opacity: 0.85,
    });
    const openLineMat = new THREE.LineBasicMaterial({
      color: "#8dc6ff",
      transparent: true,
      opacity: 0.72,
    });
    const arrowGeo = new THREE.ConeGeometry(0.065, 0.2, 10);
    const closedArrowMat = new THREE.MeshBasicMaterial({ color: "#ffe38f" });
    const openArrowMat = new THREE.MeshBasicMaterial({ color: "#9fd4ff" });

    const lineSteps = isMobile ? 44 : 60;
    const fieldItems: {
      def: FieldLineDef;
      line: THREE.Line;
      arrow: THREE.Mesh;
    }[] = [];

    lineDefs.forEach((def) => {
      const geo = new THREE.BufferGeometry();
      const positions = new Float32Array((lineSteps + 1) * 3);
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      const isClosed = def.kind === "closed";
      const line = new THREE.Line(geo, isClosed ? closedLineMat : openLineMat);
      const arrow = new THREE.Mesh(
        arrowGeo,
        isClosed ? closedArrowMat : openArrowMat
      );
      fieldGroup.add(line, arrow);
      fieldItems.push({ def, line, arrow });
    });

    const yAxisUp = new THREE.Vector3(0, 1, 0);
    const arrowDir = new THREE.Vector3();

    const updateMagnetosphereGeometry = (
      pSw: number,
      tiltDeg: number,
      bz: number
    ) => {
      const r0 = computeStandoff(pSw);
      const bzNorm = bz / 10;
      const tiltRad = (tiltDeg * Math.PI) / 180;

      // Update Shue shells
      mpMesh.geometry.dispose();
      mpMesh.geometry = createShueSurfaceGeometry(
        r0,
        0.58 + 0.05 * Math.max(0, -bzNorm),
        2.38,
        isMobile ? 28 : 40,
        isMobile ? 24 : 36
      );
      bsMesh.geometry.dispose();
      bsMesh.geometry = createShueSurfaceGeometry(
        r0 * 1.32,
        0.62,
        2.22,
        isMobile ? 24 : 34,
        isMobile ? 20 : 32
      );

      // Update all 20 field lines in-place (zero allocations for BufferGeometry!)
      fieldItems.forEach(({ def, line, arrow }) => {
        const pts = buildFieldLinePoints(def, r0, tiltRad, bzNorm, lineSteps);
        const arr = line.geometry.attributes.position.array as Float32Array;
        for (let i = 0; i <= lineSteps; i++) {
          arr[i * 3] = pts[i].x;
          arr[i * 3 + 1] = pts[i].y;
          arr[i * 3 + 2] = pts[i].z;
        }
        line.geometry.attributes.position.needsUpdate = true;

        const idx = def.kind === "closed" ? Math.floor(lineSteps * 0.62) : Math.floor(lineSteps * 0.45);
        const pA = pts[idx];
        const pB = pts[Math.min(idx + 2, lineSteps)];
        arrowDir.subVectors(pB, pA).normalize();
        arrow.position.copy(pA);
        arrow.quaternion.setFromUnitVectors(yAxisUp, arrowDir);
      });

      // Tilt auroral ovals to follow dipole tilt & expand equatorward during geomagnetic storms
      auroraGroup.rotation.z = tiltRad;
      const storm = Math.max(0, 0.5 - 0.5 * bzNorm) * (0.6 + 0.4 * Math.min(pSw, 2.5));
      const ovalScale = 0.88 + 0.34 * storm;
      auroraNorth.scale.set(ovalScale, ovalScale, 1);
      auroraSouth.scale.set(ovalScale, ovalScale, 1);
      const yOffset = Math.sqrt(Math.max(0.55, 1.0 - Math.pow(0.36 * ovalScale, 2)));
      auroraNorth.position.y = yOffset;
      auroraSouth.position.y = -yOffset;
    };

    updateMagnetosphereGeometry(
      paramsRef.current.solarWind,
      paramsRef.current.dipoleTilt,
      paramsRef.current.imfBz
    );

    // 7) Animated Solar Wind Particle Stream (deflects around Bow Shock!)
    const windCount = isMobile ? 160 : 280;
    const windPos = new Float32Array(windCount * 3);
    const windCol = new Float32Array(windCount * 3);

    interface WindParticle {
      x: number;
      y0: number;
      z0: number;
      speed: number;
    }
    const windParticles: WindParticle[] = [];
    for (let i = 0; i < windCount; i++) {
      const rInit = Math.sqrt(Math.random()) * 5.8;
      const aInit = Math.random() * Math.PI * 2;
      const y0 = rInit * Math.cos(aInit);
      const z0 = rInit * Math.sin(aInit);
      const x = -12.5 + Math.random() * 22.5;
      windParticles.push({ x, y0, z0, speed: 3.4 + Math.random() * 2.2 });

      windPos[i * 3] = x;
      windPos[i * 3 + 1] = y0;
      windPos[i * 3 + 2] = z0;

      windCol[i * 3] = 0.65;
      windCol[i * 3 + 1] = 0.90;
      windCol[i * 3 + 2] = 1.0;
    }

    const windGeo = new THREE.BufferGeometry();
    windGeo.setAttribute("position", new THREE.BufferAttribute(windPos, 3));
    windGeo.setAttribute("color", new THREE.BufferAttribute(windCol, 3));

    const windDotTex = createRadialGlowTexture([
      [0.0, "rgba(255,255,255,1)"],
      [0.45, "rgba(130,225,255,0.75)"],
      [1.0, "rgba(0,0,0,0)"],
    ]);
    const windMat = new THREE.PointsMaterial({
      size: isMobile ? 0.19 : 0.16,
      map: windDotTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const windPoints = new THREE.Points(windGeo, windMat);
    scene.add(windPoints);

    // 8) True Right-Handed GSM Coordinate Axes (+X_GSM toward Sun, +Y_GSM dusk, +Z_GSM north)
    const axisGroup = new THREE.Group();
    const axisTextures: THREE.CanvasTexture[] = [];

    const makeAxis = (end: THREE.Vector3, label: string, color: string) => {
      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        end,
      ]);
      const lineMat = new THREE.LineBasicMaterial({ color });
      const line = new THREE.Line(lineGeo, lineMat);

      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.075, 0.22, 12),
        new THREE.MeshBasicMaterial({ color })
      );
      cone.position.copy(end);
      cone.quaternion.setFromUnitVectors(yAxisUp, end.clone().normalize());

      const c = document.createElement("canvas");
      c.width = 160;
      c.height = 96;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = color;
      ctx.font = "600 34px Inter, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 80, 48);

      const tex = new THREE.CanvasTexture(c);
      axisTextures.push(tex);
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })
      );
      sprite.position.copy(end.clone().multiplyScalar(1.16));
      sprite.scale.set(0.82, 0.5, 1);

      const g = new THREE.Group();
      g.add(line, cone, sprite);
      return g;
    };

    axisGroup.add(makeAxis(new THREE.Vector3(-2.6, 0, 0), "+X GSM", "#ff5e5e"));
    axisGroup.add(makeAxis(new THREE.Vector3(0, 0, 2.4), "+Y GSM", "#5dff8a"));
    axisGroup.add(makeAxis(new THREE.Vector3(0, 2.6, 0), "+Z GSM", "#6ca0ff"));
    scene.add(axisGroup);

    // Track dynamic geometry inputs
    let lastSw = paramsRef.current.solarWind;
    let lastTilt = paramsRef.current.dipoleTilt;
    let lastBz = paramsRef.current.imfBz;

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
    const auroraColor = new THREE.Color();

    const animate = (now: number) => {
      animRef.current = requestAnimationFrame(animate);
      if (document.hidden) {
        lastNow = now;
        return;
      }

      const dtSec = Math.min((now - lastNow) / 1000, 0.05);
      lastNow = now;

      const p = paramsRef.current;

      // Rebuild deformed field lines & Shue shells only when physical parameters change
      if (
        Math.abs(p.solarWind - lastSw) > 0.01 ||
        Math.abs(p.dipoleTilt - lastTilt) > 0.1 ||
        Math.abs(p.imfBz - lastBz) > 0.1
      ) {
        updateMagnetosphereGeometry(p.solarWind, p.dipoleTilt, p.imfBz);
        lastSw = p.solarWind;
        lastTilt = p.dipoleTilt;
        lastBz = p.imfBz;
      }

      if (!p.paused) {
        simTime += dtSec;
        earth.rotation.y += dtSec * 0.14;
      }

      const r0 = computeStandoff(p.solarWind);
      const bzNorm = p.imfBz / 10;
      const storm = Math.max(0, 0.5 - 0.5 * bzNorm);

      // Update shaders
      sunMat.uniforms.uTime.value = simTime;
      mpMat.uniforms.uTime.value = simTime;
      bsMat.uniforms.uTime.value = simTime;

      sliceMat.uniforms.uTime.value = simTime;
      sliceMat.uniforms.uOpacity.value = p.planeOpacity;
      sliceMat.uniforms.uStandoff.value = r0;
      sliceMat.uniforms.uBzNorm.value = bzNorm;
      sliceMat.uniforms.uMode.value = p.sliceMode === "equatorial" ? 1.0 : 0.0;

      // Orient slice plane & subtle reference grid
      const showSlice = p.sliceMode !== "off";
      sliceMesh.visible = showSlice;
      gridHelper.visible = showSlice && p.sliceMode === "equatorial";
      if (p.sliceMode === "equatorial") {
        sliceMesh.rotation.set(-Math.PI / 2, 0, 0);
        sliceMesh.position.set(0.8, -0.02, 0);
      } else {
        sliceMesh.rotation.set(0, 0, 0);
        sliceMesh.position.set(0.8, 0, 0);
      }

      // Pulse auroral ovals (brighter emerald -> magenta shimmer during geomagnetic storms)
      auroraColor.setHSL(
        0.42 + storm * 0.36,
        0.9,
        0.58 + 0.12 * Math.sin(simTime * 3.5)
      );
      auroraMat.color.copy(auroraColor);
      auroraMat.opacity = 0.45 + 0.35 * storm + 0.15 * Math.sin(simTime * 4.0);

      // Visibility toggles
      fieldGroup.visible = p.showFieldLines;
      boundaryGroup.visible = p.showBoundaries;
      windPoints.visible = p.showSolarWind;
      axisGroup.visible = p.showAxes;

      // Animate solar wind particles deflecting smoothly around the Shue bow shock
      if (p.showSolarWind && !p.paused) {
        const posArr = windGeo.attributes.position.array as Float32Array;
        const colArr = windGeo.attributes.color.array as Float32Array;
        const speedMult = 0.65 + 0.55 * p.solarWind;
        const rBS = r0 * 1.32;

        for (let i = 0; i < windCount; i++) {
          const wp = windParticles[i];
          wp.x += wp.speed * speedMult * dtSec;
          if (wp.x > 10.5) {
            wp.x = -12.5 - Math.random() * 1.5;
          }

          // Compute analytic bow-shock deflection radius at particle's x
          const rho0 = Math.hypot(wp.y0, wp.z0);
          let y = wp.y0;
          let z = wp.z0;
          let shocked = 0;

          if (wp.x > -rBS * 1.25) {
            // Parabolic minimum standoff envelope around the magnetosphere
            const dx = wp.x + rBS * 1.02;
            const minRho = dx > 0 ? Math.sqrt(dx * rBS * 1.95) : 0;
            if (rho0 < minRho + 0.4) {
              const targetRho = Math.max(rho0, minRho + 0.22);
              const scale = rho0 > 1e-3 ? targetRho / rho0 : 1;
              y = wp.y0 * scale;
              z = wp.z0 * scale;
              shocked = Math.min(1, (minRho - rho0 + 0.8) / 1.8);
            }
          }

          posArr[i * 3] = wp.x;
          posArr[i * 3 + 1] = y;
          posArr[i * 3 + 2] = z;

          // Shocked magnetosheath plasma glows warm amber-cyan vs cool solar wind blue
          colArr[i * 3] = 0.52 + 0.48 * shocked;
          colArr[i * 3 + 1] = 0.86 - 0.18 * shocked;
          colArr[i * 3 + 2] = 1.0 - 0.52 * shocked;
        }
        windGeo.attributes.position.needsUpdate = true;
        windGeo.attributes.color.needsUpdate = true;
      }

      controls.update();
      renderer.render(scene, camera);
    };

    animRef.current = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animRef.current);
      ro.disconnect();
      window.removeEventListener("resize", resize);
      controls.dispose();

      // Dispose every GPU geometry, material, and texture
      starGeo.dispose();
      starMat.dispose();
      earthGeo.dispose();
      earthMat.dispose();
      earthTexture.dispose();
      atmoGeo.dispose();
      atmoMat.dispose();
      auroraGeo.dispose();
      auroraMat.dispose();
      sunGeo.dispose();
      sunMat.dispose();
      sunGlowTex.dispose();
      sunGlowMat.dispose();
      sliceGeo.dispose();
      sliceMat.dispose();
      gridHelper.geometry.dispose();
      gridMaterials.forEach((m) => m.dispose());
      mpMesh.geometry.dispose();
      bsMesh.geometry.dispose();
      mpMat.dispose();
      bsMat.dispose();

      fieldItems.forEach(({ line }) => line.geometry.dispose());
      closedLineMat.dispose();
      openLineMat.dispose();
      arrowGeo.dispose();
      closedArrowMat.dispose();
      openArrowMat.dispose();

      windGeo.dispose();
      windMat.dispose();
      windDotTex.dispose();

      axisGroup.traverse((obj) => {
        const m = obj as THREE.Mesh | THREE.Line | THREE.Sprite;
        if ("geometry" in m && m.geometry) m.geometry.dispose();
        if (m.material) {
          if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
          else m.material.dispose();
        }
      });
      axisTextures.forEach((t) => t.dispose());

      renderer.dispose();
      if (mount.contains(renderer.domElement)) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Derived physical space-weather readouts
  const standoffRE = 10.6 * Math.pow(Math.max(solarWind, 0.35), -0.22);
  const windSpeedKmS = Math.round(320 + solarWind * 185);
  const stormLevel =
    imfBz <= -6 && solarWind >= 1.8
      ? { label: "G3 Storm", color: "text-rose-300" }
      : imfBz <= -2.5 || solarWind >= 1.6
      ? { label: "Active", color: "text-amber-300" }
      : { label: "Quiet", color: "text-emerald-300" };

  if (!supported) {
    return (
      <div className="flex items-center justify-center w-full h-[78vh] min-h-[460px] bg-[#020416] text-white/60">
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
      className={`relative w-full overflow-hidden bg-[#020416] select-none ${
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
        className="absolute top-3.5 left-11 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#070c24]/70 backdrop-blur-md border border-white/10 text-white/65 hover:text-white hover:border-white/25 text-[11px] tracking-wider uppercase transition-colors z-20"
      >
        <ArrowLeft size={13} />
        Back
      </Link>

      <div className="hidden sm:flex items-center gap-2 absolute top-3.5 left-1/2 -translate-x-1/2 bg-[#070c24]/75 border border-white/10 backdrop-blur-md rounded-full px-4 py-1.5 text-white/75 text-[11px] tracking-wide z-20 whitespace-nowrap">
        <span>GSM Magnetosphere</span>
        <span className="text-white/25">·</span>
        <span className={stormLevel.color}>{stormLevel.label}</span>
      </div>

      {/* Top-Right Quick Actions */}
      <div className="absolute top-3.5 right-3.5 flex items-center gap-1.5 z-20">
        <button
          onClick={() => setPaused((v) => !v)}
          title={paused ? "Resume simulation" : "Pause simulation"}
          className="p-2 rounded-lg bg-[#070c24]/75 border border-white/10 backdrop-blur-md text-white/70 hover:text-white hover:border-white/25 transition-colors"
        >
          {paused ? <Play size={14} /> : <Pause size={14} />}
        </button>
        <button
          onClick={resetView}
          title="Reset view"
          className="p-2 rounded-lg bg-[#070c24]/75 border border-white/10 backdrop-blur-md text-white/70 hover:text-white hover:border-white/25 transition-colors"
        >
          <RotateCcw size={14} />
        </button>
        <button
          onClick={() => setInfoOpen((v) => !v)}
          title="Physics notes"
          className={`p-2 rounded-lg border backdrop-blur-md transition-colors ${
            infoOpen
              ? "bg-white/15 border-white/25 text-white"
              : "bg-[#070c24]/75 border-white/10 text-white/70 hover:text-white"
          }`}
        >
          <Info size={14} />
        </button>
        <button
          onClick={toggleFullscreen}
          title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          className="p-2 rounded-lg bg-[#070c24]/75 border border-white/10 backdrop-blur-md text-white/70 hover:text-white hover:border-white/25 transition-colors"
        >
          {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>

      {/* Collapsible Controls Panel */}
      {!panelOpen ? (
        <button
          onClick={() => setPanelOpen(true)}
          className="absolute top-14 left-3.5 flex items-center gap-2 px-3 py-2 rounded-xl bg-[#070c24]/80 border border-white/15 backdrop-blur-md text-white/85 hover:text-white text-xs z-20 transition-colors"
        >
          <SlidersHorizontal size={13} />
          <span>Controls</span>
        </button>
      ) : (
        <div className="absolute top-14 left-3.5 bg-[#070c24]/80 border border-white/15 backdrop-blur-md rounded-2xl p-4 space-y-3 text-white/80 text-xs z-20 w-[252px] max-h-[calc(100%-5rem)] overflow-y-auto shadow-2xl">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-serif text-white tracking-wide">
              Earth Magnetosphere
            </h3>
            <button
              onClick={() => setPanelOpen(false)}
              aria-label="Collapse controls"
              className="text-white/45 hover:text-white transition-colors p-0.5"
            >
              <X size={14} />
            </button>
          </div>

          {/* Intensity Slice Mode */}
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                { id: "meridional", label: "XZ Slice" },
                { id: "equatorial", label: "XY Slice" },
                { id: "off", label: "No Slice" },
              ] as { id: SliceMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                onClick={() => setSliceMode(opt.id)}
                className={`px-1.5 py-1.5 rounded-lg text-[10px] tracking-wide border transition-colors ${
                  sliceMode === opt.id
                    ? "bg-sky-400/20 border-sky-300/50 text-sky-100"
                    : "bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="h-px bg-white/10" />

          <label className="flex items-center justify-between gap-2">
            <span className="text-white/70">Solar Wind</span>
            <input
              type="range"
              min="0.5"
              max="2.8"
              step="0.05"
              value={solarWind}
              onChange={(e) => setSolarWind(parseFloat(e.target.value))}
              className="w-24 accent-sky-400"
            />
            <span className="w-11 text-right tabular-nums text-[11px]">
              {windSpeedKmS}
            </span>
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="text-white/70">IMF Bz</span>
            <input
              type="range"
              min="-10"
              max="10"
              step="0.5"
              value={imfBz}
              onChange={(e) => setImfBz(parseFloat(e.target.value))}
              className="w-24 accent-sky-400"
            />
            <span className="w-11 text-right tabular-nums text-[11px]">
              {imfBz > 0 ? `+${imfBz.toFixed(0)}` : imfBz.toFixed(0)}nT
            </span>
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="text-white/70">Dipole Tilt</span>
            <input
              type="range"
              min="-23.5"
              max="23.5"
              step="0.5"
              value={dipoleTilt}
              onChange={(e) => setDipoleTilt(parseFloat(e.target.value))}
              className="w-24 accent-sky-400"
            />
            <span className="w-11 text-right tabular-nums text-[11px]">
              {dipoleTilt.toFixed(0)}°
            </span>
          </label>

          {sliceMode !== "off" && (
            <label className="flex items-center justify-between gap-2">
              <span className="text-white/70">Slice Opacity</span>
              <input
                type="range"
                min="0.1"
                max="1.0"
                step="0.02"
                value={planeOpacity}
                onChange={(e) => setPlaneOpacity(parseFloat(e.target.value))}
                className="w-24 accent-sky-400"
              />
              <span className="w-11 text-right tabular-nums text-[11px]">
                {Math.round(planeOpacity * 100)}%
              </span>
            </label>
          )}

          <div className="h-px bg-white/10" />

          <div className="space-y-2">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Magnetic field lines</span>
              <input
                type="checkbox"
                checked={showFieldLines}
                onChange={(e) => setShowFieldLines(e.target.checked)}
                className="accent-sky-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Bow shock &amp; magnetopause</span>
              <input
                type="checkbox"
                checked={showBoundaries}
                onChange={(e) => setShowBoundaries(e.target.checked)}
                className="accent-sky-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Solar wind stream</span>
              <input
                type="checkbox"
                checked={showSolarWind}
                onChange={(e) => setShowSolarWind(e.target.checked)}
                className="accent-sky-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">GSM axes</span>
              <input
                type="checkbox"
                checked={showAxes}
                onChange={(e) => setShowAxes(e.target.checked)}
                className="accent-sky-400"
              />
            </label>
          </div>

          <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2 text-[10px] space-y-1 text-white/60 tabular-nums">
            <div className="flex justify-between">
              <span>Standoff (R_mp)</span>
              <span className="text-white/85">{standoffRE.toFixed(1)} R_E</span>
            </div>
            <div className="flex justify-between">
              <span>Solar Wind</span>
              <span className="text-white/85">{windSpeedKmS} km/s</span>
            </div>
            <div className="flex justify-between">
              <span>Geomagnetic State</span>
              <span className={stormLevel.color}>{stormLevel.label}</span>
            </div>
          </div>

          {sliceMode !== "off" && (
            <div className="space-y-1">
              <div className="flex justify-between text-[9px] text-white/45 uppercase tracking-wider">
                <span>Weak |B|</span>
                <span>Intensity Slice</span>
                <span>Strong |B|</span>
              </div>
              <div
                className="h-1.5 w-full rounded-full"
                style={{
                  background:
                    "linear-gradient(90deg, #0a0838 0%, #6b0f94 25%, #e0337a 52%, #fc9e29 78%, #fff5a3 100%)",
                }}
              />
            </div>
          )}

          <p className="text-[10px] text-white/35">
            Drag to orbit · scroll / pinch to zoom
          </p>
        </div>
      )}

      {/* Physics Info Card */}
      {infoOpen && (
        <div className="absolute bottom-3.5 right-3.5 bg-[#070c24]/80 border border-white/15 backdrop-blur-md rounded-2xl p-3.5 text-white/65 text-[11px] z-20 max-w-[280px] leading-relaxed shadow-2xl">
          <div className="flex items-start justify-between gap-2 mb-1">
            <span className="text-white/90 font-serif text-xs">
              Solar Wind &amp; Magnetosphere
            </span>
            <button
              onClick={() => setInfoOpen(false)}
              aria-label="Close info"
              className="text-white/40 hover:text-white transition-colors"
            >
              <X size={12} />
            </button>
          </div>
          Supersonic solar wind plasma compresses Earth&apos;s dayside dipole
          behind a bow shock and stretches nightside field lines into an
          extended magnetotail. Southward IMF Bz (&lt; 0) intensifies tail
          reconnection and brightens the polar auroral ovals.
        </div>
      )}
    </div>
  );
};

export default Magnetosphere;
