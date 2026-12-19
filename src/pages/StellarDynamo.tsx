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

const R_STAR = 2.0; // Visual stellar radius in Three.js world units
const R_SOURCE = 3.25; // PFSS source-surface radius (in units of R_STAR)
const TWO_PI = Math.PI * 2;
const RM_CRIT = 40.0; // Critical magnetic Reynolds number for dynamo onset

type SurfaceMode = "photosphere" | "magnetogram";
type PresetKey = "solar" | "mdwarf" | "slow" | "active";

interface DynamoParams {
  rotation: number; // Omega_tilde in [0.2, 3.0]
  convection: number; // u_c in [0.2, 2.5]
  diffusivity: number; // eta_tilde in [0.15, 2.5]
  convDepth: number; // d_cz = 1 - r_tach / R_* in [0.2, 1.0]
  cycleEnabled: boolean;
  surfaceMode: SurfaceMode;
  showFieldLines: boolean;
  showToroidal: boolean;
  showPlasmaFlow: boolean;
  autoRotate: boolean;
  paused: boolean;
}

interface DynamoState {
  ro: number;
  rm: number;
  rTach: number; // r_tach / R_* in [0, 0.8]
  ampSat: number;
  toroidalStrength: number; // 0..1 normalized Omega-effect amplitude
  toroidalLat: number; // active belt latitude in radians
  toroidalSign: number; // +1 or -1 (flips each Hale half-cycle)
  fDip: number; // Christensen-Aubert surface dipolarity fraction (0..1)
  regime: string;
  regimeColor: string;
  // Multipole Gauss coefficients (normalized surface field weights)
  g10: number;
  g11: number;
  g20: number;
  g22: number;
  g30: number;
  g32: number;
}

const PRESETS: Record<
  PresetKey,
  {
    label: string;
    rotation: number;
    convection: number;
    diffusivity: number;
    convDepth: number;
    cycleEnabled: boolean;
  }
> = {
  solar: {
    label: "Sun (αΩ)",
    rotation: 1.05,
    convection: 1.0,
    diffusivity: 0.45,
    convDepth: 0.30,
    cycleEnabled: true,
  },
  mdwarf: {
    label: "M-Dwarf (α²)",
    rotation: 2.35,
    convection: 0.65,
    diffusivity: 0.50,
    convDepth: 0.98,
    cycleEnabled: false,
  },
  slow: {
    label: "Slow Rotator",
    rotation: 0.35,
    convection: 1.85,
    diffusivity: 0.40,
    convDepth: 0.42,
    cycleEnabled: false,
  },
  active: {
    label: "Young Active",
    rotation: 2.15,
    convection: 1.65,
    diffusivity: 0.28,
    convDepth: 0.38,
    cycleEnabled: true,
  },
};

/**
 * Evaluates dimensionless MHD dynamo diagnostics and real spherical-harmonic
 * Gauss coefficients g_{lm} from internal transport parameters + cycle phase.
 */
function computeDynamoState(p: DynamoParams, cyclePhase: number): DynamoState {
  const rTach = Math.max(0, 1.0 - p.convDepth);

  // Convective Rossby number: Ro ~ u_c / (2 * Omega * sqrt(d_cz))
  const ro = (0.14 * p.convection) / (Math.max(p.rotation, 0.1) * Math.sqrt(Math.max(p.convDepth, 0.15)));

  // Magnetic Reynolds number: Rm ~ u_c * d_cz / eta
  const rm = (120.0 * p.convection * Math.max(p.convDepth, 0.18)) / Math.max(p.diffusivity, 0.08);

  // Parker-quenched dynamo saturation amplitude
  const supercritical = rm > RM_CRIT;
  const ampSat = supercritical
    ? Math.sqrt((rm - RM_CRIT) / (rm + 0.55 * RM_CRIT))
    : 0.12 * (rm / RM_CRIT);

  // Christensen & Aubert (2006) dipolar-to-multipolar transition around Ro_c ~ 0.12-0.14
  const wDip = 1.0 / (1.0 + Math.exp((ro - 0.14) / 0.042));

  // Small-scale multipole excitation grows with (1 - wDip) and supercritical Rm
  const rmCascade = Math.min(1.0, Math.log(1.0 + rm / RM_CRIT) / 2.2);
  const wMulti = (1.0 - wDip) * (0.55 + 0.45 * rmCascade) + 0.16 * rmCascade;

  // Non-axisymmetric (m > 0) strength: enhanced at high Ro or vigorous rapid convection
  const nonAxi =
    0.12 +
    0.65 * (1.0 - wDip) +
    0.35 * Math.max(0, Math.min(1, (p.convection - 1.1) * 0.7)) * Math.min(1, p.rotation / 1.8);

  // Tachocline Omega-effect shear peaks when a radiative-convective interface exists
  const tachFactor = Math.sin(Math.min(1, rTach / 0.72) * Math.PI * 0.5);
  const omegaShear =
    ampSat *
    Math.min(1.0, (p.rotation * (0.45 + 0.55 * tachFactor)) / (0.85 + 0.65 * p.diffusivity));

  // Hale dynamo cycle modulation (poloidal ~ cos(psi), toroidal ~ sin(psi))
  const cosCyc = p.cycleEnabled ? Math.cos(cyclePhase) : 1.0;
  const sinCyc = p.cycleEnabled ? Math.sin(cyclePhase) : 0.65;
  const absSin = Math.abs(sinCyc);

  // Multipole Gauss coefficients
  const g10 = ampSat * (1.15 * wDip + 0.12) * cosCyc;
  const g11 = ampSat * (0.28 * nonAxi * (0.4 + 0.6 * wDip) + 0.25 * wMulti * nonAxi) * (0.55 + 0.45 * absSin);
  const g20 = ampSat * (0.38 * wMulti + 0.28 * omegaShear * absSin) * (p.cycleEnabled ? Math.sin(cyclePhase + 0.4) : 0.6);
  const g22 = ampSat * (0.52 * wMulti * nonAxi + 0.24 * omegaShear * absSin);
  const g30 = ampSat * (0.34 * wMulti + 0.18 * rmCascade * (1.0 - 0.5 * wDip)) * (p.cycleEnabled ? -cosCyc : 1.0);
  const g32 = ampSat * (0.46 * wMulti * nonAxi * (0.6 + 0.4 * rmCascade));

  // Exact surface RMS dipolarity fraction f_dip (Christensen & Aubert 2006)
  // Energy per degree l scales as (l + 1) * sum_m g_{lm}^2
  const e1 = 2.0 * (g10 * g10 + g11 * g11);
  const e2 = 3.0 * (g20 * g20 + g22 * g22);
  const e3 = 4.0 * (g30 * g30 + g32 * g32);
  const eTot = Math.max(e1 + e2 + e3, 1e-6);
  const fDip = Math.sqrt(e1 / eTot);

  // Active toroidal flux belt latitude (migrates equatorward in Hale cycle: 34 deg -> 10 deg)
  const halfPhase = ((cyclePhase % Math.PI) + Math.PI) % Math.PI;
  const toroidalLat = p.cycleEnabled
    ? (36 - 24 * (halfPhase / Math.PI)) * (Math.PI / 180)
    : 22 * (Math.PI / 180);
  const toroidalStrength = Math.min(1.0, omegaShear * (0.25 + 0.95 * absSin));
  const toroidalSign = sinCyc >= 0 ? 1 : -1;

  let regime = "αΩ Solar-like";
  let regimeColor = "text-amber-300";
  if (!supercritical) {
    regime = "Subcritical (Decaying)";
    regimeColor = "text-slate-400";
  } else if (fDip >= 0.68 && rTach < 0.22) {
    regime = "α² Dipolar (Convective)";
    regimeColor = "text-sky-300";
  } else if (fDip >= 0.62) {
    regime = "αΩ Dipolar";
    regimeColor = "text-amber-300";
  } else if (ro > 0.16) {
    regime = "Multipolar Turbulent";
    regimeColor = "text-rose-300";
  } else {
    regime = "α²Ω Non-Axisymmetric";
    regimeColor = "text-fuchsia-300";
  }

  return {
    ro,
    rm,
    rTach,
    ampSat,
    toroidalStrength,
    toroidalLat,
    toroidalSign,
    fDip,
    regime,
    regimeColor,
    g10,
    g11,
    g20,
    g22,
    g30,
    g32,
  };
}

/**
 * Exact analytic divergence-free external multipole field B(x,y,z) = -grad(Phi)
 * in normalized stellar coordinates (r_tilde = |pos| / R_STAR, Y = rotation axis).
 */
function evalMagneticField(
  x: number,
  y: number,
  z: number,
  st: DynamoState,
  out: THREE.Vector3
): THREE.Vector3 {
  const r2 = x * x + y * y + z * z;
  const r = Math.sqrt(Math.max(r2, 1e-6));
  const r4 = r2 * r2;
  const invR5 = 1.0 / (r4 * r);
  const invR7 = invR5 / r2;
  const invR9 = invR7 / r2;

  let bx = 0;
  let by = 0;
  let bz = 0;

  // (1,0) Axial Dipole: Phi = y / r^3
  if (Math.abs(st.g10) > 1e-5) {
    const c = st.g10 * invR5;
    bx += c * (3 * x * y);
    by += c * (3 * y * y - r2);
    bz += c * (3 * z * y);
  }

  // (1,1) Equatorial Dipole: Phi = x / r^3
  if (Math.abs(st.g11) > 1e-5) {
    const c = st.g11 * invR5;
    bx += c * (3 * x * x - r2);
    by += c * (3 * x * y);
    bz += c * (3 * x * z);
  }

  // (2,0) Axial Quadrupole: Phi = (3y^2 - r^2) / (2 r^5)
  if (Math.abs(st.g20) > 1e-5) {
    const c = 0.5 * st.g20 * invR7;
    const tXZ = 15 * y * y - 3 * r2;
    bx += c * x * tXZ;
    by += c * y * (15 * y * y - 9 * r2);
    bz += c * z * tXZ;
  }

  // (2,2) Sectoral Quadrupole: Phi = (x^2 - z^2) / r^5
  if (Math.abs(st.g22) > 1e-5) {
    const c = st.g22 * invR7;
    const d = x * x - z * z;
    bx += c * x * (5 * d - 2 * r2);
    by += c * (5 * y * d);
    bz += c * z * (5 * d + 2 * r2);
  }

  // (3,0) Axial Octupole: Phi = y(5y^2 - 3r^2) / (2 r^7)
  if (Math.abs(st.g30) > 1e-5) {
    const c = 0.5 * st.g30 * invR9;
    const y2 = y * y;
    const tXZ = 35 * y2 - 15 * r2;
    bx += c * x * y * tXZ;
    by += c * (35 * y2 * y2 - 30 * r2 * y2 + 3 * r4);
    bz += c * z * y * tXZ;
  }

  // (3,2) Tesseral Octupole: Phi = y(x^2 - z^2) / r^7
  if (Math.abs(st.g32) > 1e-5) {
    const c = st.g32 * invR9;
    const d = x * x - z * z;
    bx += c * x * y * (7 * d - 2 * r2);
    by += c * d * (7 * y * y - r2);
    bz += c * z * y * (7 * d + 2 * r2);
  }

  return out.set(bx, by, bz);
}

/**
 * Builds the 7/8th star outer shell (removing the front-upper octant x > 0, y > 0, z > 0)
 * with exact outward unit normals and zero seams along the cut edges.
 */
function createOctantCutawaySphere(radius: number, latSegs: number, lonSegs: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  // Ensure exact grid vertices sit on theta = PI/2 and phi = 0, PI/2
  const halfLat = Math.max(8, Math.round(latSegs / 2));
  const totalLat = halfLat * 2;
  const qLon = Math.max(8, Math.round(lonSegs / 4));
  const totalLon = qLon * 4;

  for (let i = 0; i <= totalLat; i++) {
    const theta = (i / totalLat) * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    for (let j = 0; j <= totalLon; j++) {
      const phi = (j / totalLon) * TWO_PI;
      const nx = sinT * Math.cos(phi);
      const ny = cosT;
      const nz = sinT * Math.sin(phi);
      positions.push(nx * radius, ny * radius, nz * radius);
      normals.push(nx, ny, nz);
    }
  }

  for (let i = 0; i < totalLat; i++) {
    for (let j = 0; j < totalLon; j++) {
      // Skip the octant where theta in [0, PI/2) (y > 0) and phi in [0, PI/2) (x > 0, z > 0)
      if (i < halfLat && j < qLon) continue;
      const a = i * (totalLon + 1) + j;
      const b = (i + 1) * (totalLon + 1) + j;
      const c = (i + 1) * (totalLon + 1) + j + 1;
      const d = i * (totalLon + 1) + j + 1;
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

/**
 * Builds one quarter-disc sealing one wall of the removed octant (plane = "xy" | "yz" | "xz").
 */
function createQuarterDiscGeometry(
  radius: number,
  plane: "xy" | "yz" | "xz",
  radSegs: number,
  angSegs: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];

  for (let ir = 0; ir <= radSegs; ir++) {
    const r = (ir / radSegs) * radius;
    for (let ia = 0; ia <= angSegs; ia++) {
      const a = (ia / angSegs) * (Math.PI * 0.5);
      const u = r * Math.cos(a);
      const v = r * Math.sin(a);
      if (plane === "xy") positions.push(u, v, 0);
      else if (plane === "yz") positions.push(0, v, u);
      else positions.push(u, 0, v);
    }
  }

  for (let ir = 0; ir < radSegs; ir++) {
    for (let ia = 0; ia < angSegs; ia++) {
      const a = ir * (angSegs + 1) + ia;
      const b = (ir + 1) * (angSegs + 1) + ia;
      const c = (ir + 1) * (angSegs + 1) + ia + 1;
      const d = ir * (angSegs + 1) + ia + 1;
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Photosphere + ZDI Radial Magnetogram GPU Shader (zero-cost surface switch!).
 * Computes exact surface B_r from the 6 active multipole Gauss coefficients.
 */
function createPhotosphereShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uConvection: { value: 1.0 },
      uRotation: { value: 1.0 },
      uMagnetogram: { value: 0.0 },
      uG10: { value: 1.0 },
      uG11: { value: 0.0 },
      uG20: { value: 0.0 },
      uG22: { value: 0.0 },
      uG30: { value: 0.0 },
      uG32: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vNormalObj;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vNormalObj = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uConvection;
      uniform float uRotation;
      uniform float uMagnetogram;
      uniform float uG10;
      uniform float uG11;
      uniform float uG20;
      uniform float uG22;
      uniform float uG30;
      uniform float uG32;

      varying vec3 vNormalObj;
      varying vec3 vNormalW;
      varying vec3 vViewDir;

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i + vec3(0.0, 0.0, 0.0)), hash3(i + vec3(1.0, 0.0, 0.0)), f.x),
              mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x),
              mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
          f.z
        );
      }

      void main() {
        vec3 n = normalize(vNormalObj);

        // Exact surface radial magnetic field B_r = (l+1) * Phi at r = 1
        float br =
          2.0 * uG10 * n.y +
          2.0 * uG11 * n.x +
          1.5 * uG20 * (3.0 * n.y * n.y - 1.0) +
          3.0 * uG22 * (n.x * n.x - n.z * n.z) +
          2.0 * uG30 * n.y * (5.0 * n.y * n.y - 3.0) +
          4.0 * uG32 * n.y * (n.x * n.x - n.z * n.z);

        // Differential rotation shear of granulation pattern (equator rotates faster)
        float lat2 = n.y * n.y;
        float shearAngle = uTime * (0.14 + 0.12 * uRotation) * (1.0 - 0.35 * lat2);
        float cs = cos(shearAngle);
        float sn = sin(shearAngle);
        vec3 rotN = vec3(n.x * cs - n.z * sn, n.y, n.x * sn + n.z * cs);

        // 3-octave boiling photospheric granulation
        float cellScale = 7.5 + 3.0 * uConvection;
        vec3 p = rotN * cellScale + vec3(0.0, uTime * 0.12 * uConvection, 0.0);
        float gran = 0.55 * noise3(p) + 0.30 * noise3(p * 2.1 + 3.7) + 0.15 * noise3(p * 4.3 - 1.9);

        float limb = clamp(dot(normalize(vNormalW), normalize(vViewDir)), 0.0, 1.0);
        float limbDark = 0.44 + 0.56 * pow(max(limb, 0.001), 0.48);

        // Photosphere base color (deep convective lanes -> bright golden-white granules)
        vec3 laneCol = vec3(0.72, 0.20, 0.02);
        vec3 midCol = vec3(1.00, 0.58, 0.12);
        vec3 hotCol = vec3(1.00, 0.94, 0.72);
        vec3 photo = mix(laneCol, midCol, smoothstep(0.24, 0.60, gran));
        photo = mix(photo, hotCol, smoothstep(0.60, 0.88, gran));

        // Magnetic starspots & bright facular rings where |B_r| concentrates
        float absBr = abs(br);
        float spotNoise = noise3(rotN * 14.0 + 7.1);
        float spotMask = smoothstep(0.95, 1.75, absBr * (0.75 + 0.45 * spotNoise));
        float faculae = smoothstep(0.55, 1.05, absBr) * (1.0 - spotMask);
        photo = mix(photo, vec3(0.18, 0.05, 0.02), spotMask * 0.78);
        photo += vec3(0.32, 0.24, 0.10) * faculae * 0.45;
        photo *= limbDark;

        // ZDI radial magnetogram colormap (Blue = inward -B_r, Dark neutral, Red/Amber = outward +B_r)
        float brNorm = clamp(br * 0.65, -1.0, 1.0);
        vec3 negCol = mix(vec3(0.06, 0.24, 0.72), vec3(0.38, 0.86, 1.00), abs(brNorm));
        vec3 posCol = mix(vec3(0.75, 0.14, 0.08), vec3(1.00, 0.78, 0.30), abs(brNorm));
        vec3 neutralCol = vec3(0.16, 0.15, 0.22) * (0.8 + 0.35 * gran);
        vec3 zdi = brNorm >= 0.0
          ? mix(neutralCol, posCol, smoothstep(0.04, 0.85, brNorm))
          : mix(neutralCol, negCol, smoothstep(0.04, 0.85, -brNorm));
        // Subtle contour lines on magnetogram
        float contour = smoothstep(0.06, 0.0, abs(fract(br * 1.5) - 0.5));
        zdi += vec3(0.22) * contour;
        zdi *= (0.58 + 0.42 * limbDark);

        vec3 finalCol = mix(photo, zdi, uMagnetogram);
        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
  });
}

/**
 * Interior Octant Cutaway Wall Shader:
 * Renders the radiative core, tachocline shear ring, animated convective plumes
 * (with Taylor-Proudman alignment at low Ro), and buried toroidal B_phi belts.
 */
function createInteriorCutawayShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uRTach: { value: 0.70 },
      uConvection: { value: 1.0 },
      uRo: { value: 0.13 },
      uToroidalStrength: { value: 0.7 },
      uToroidalLat: { value: 0.38 },
      uToroidalSign: { value: 1.0 },
      uStarRadius: { value: R_STAR },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uRTach;
      uniform float uConvection;
      uniform float uRo;
      uniform float uToroidalStrength;
      uniform float uToroidalLat;
      uniform float uToroidalSign;
      uniform float uStarRadius;

      varying vec3 vLocalPos;

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i + vec3(0.0, 0.0, 0.0)), hash3(i + vec3(1.0, 0.0, 0.0)), f.x),
              mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x),
              mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
          f.z
        );
      }

      void main() {
        vec3 p = vLocalPos / uStarRadius; // normalized stellar radius in [0, 1]
        float r = length(p);
        if (r > 1.001) discard;

        // 1) Radiative core color (nuclear core white-blue -> warm golden radiative zone)
        vec3 coreCenter = vec3(0.95, 0.97, 1.00);
        vec3 radOuter = vec3(1.00, 0.72, 0.28);
        float coreFrac = clamp(r / max(uRTach, 0.15), 0.0, 1.0);
        vec3 radCol = mix(coreCenter, radOuter, pow(max(coreFrac, 0.001), 0.85));
        float radSubtle = 0.94 + 0.06 * noise3(p * 8.0 + uTime * 0.05);
        radCol *= radSubtle;

        // 2) Convection zone plumes (radial convective rolls; columnar Taylor-Proudman stretch at low Ro)
        float colStretch = mix(0.45, 1.15, clamp(uRo / 0.25, 0.0, 1.0));
        vec3 flowDir = normalize(p + vec3(1e-4));
        vec3 plumeCoord = vec3(p.x, p.y * colStretch, p.z) * (8.5 + 3.5 * uConvection)
          - flowDir * (uTime * 0.65 * uConvection);
        float n1 = noise3(plumeCoord);
        float n2 = noise3(plumeCoord * 2.0 + vec3(3.1, -2.4, 1.7));
        float plume = 0.65 * n1 + 0.35 * n2;

        // Thermal gradient cools radially outward from tachocline to photosphere
        float czFrac = clamp((r - uRTach) / max(1.0 - uRTach, 0.08), 0.0, 1.0);
        vec3 hotUp = mix(vec3(1.00, 0.86, 0.42), vec3(1.00, 0.56, 0.14), czFrac);
        vec3 coolDown = mix(vec3(0.68, 0.20, 0.04), vec3(0.35, 0.08, 0.02), czFrac);
        vec3 czCol = mix(coolDown, hotUp, smoothstep(0.24, 0.76, plume));

        // Smooth blend across radiative/convective boundary
        float czMask = uRTach > 0.04
          ? smoothstep(uRTach - 0.025, uRTach + 0.035, r)
          : 1.0;
        vec3 col = mix(radCol, czCol, czMask);

        // 3) Tachocline shear boundary ring (bright when radiative core exists)
        if (uRTach > 0.06) {
          float drT = (r - uRTach) / 0.028;
          float tachRing = exp(-(drT * drT));
          vec3 tachCol = mix(vec3(0.45, 0.82, 1.0), vec3(1.0, 0.90, 0.52), 0.5 + 0.5 * uToroidalStrength);
          col = mix(col, tachCol, tachRing * (0.35 + 0.45 * uToroidalStrength));
        }

        // 4) Buried toroidal magnetic flux belt signature on meridional cut walls
        float lat = asin(clamp(p.y / max(r, 1e-4), -1.0, 1.0));
        float beltR = max(uRTach + 0.04, 0.45);
        float dR = (r - beltR) / 0.095;
        float dLat = (abs(lat) - uToroidalLat) / 0.16;
        float belt = exp(-(dR * dR) - (dLat * dLat)) * uToroidalStrength;
        vec3 beltCol = uToroidalSign > 0.0 ? vec3(1.0, 0.36, 0.18) : vec3(0.28, 0.78, 1.0);
        col += beltCol * belt * 0.55;

        // Crisp subtle rim highlight near photosphere edge
        float rim = smoothstep(0.955, 1.0, r);
        col = mix(col, vec3(1.0, 0.75, 0.32), rim * 0.45);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

function createCoronaGlowShader(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uActivity: { value: 0.7 },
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
      uniform float uActivity;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        float rim = pow(clamp(1.0 + dot(normalize(vNormalW), normalize(vViewDir)), 0.0, 1.0), 2.8);
        vec3 col = mix(vec3(1.0, 0.48, 0.12), vec3(1.0, 0.78, 0.35), rim);
        gl_FragColor = vec4(col, rim * (0.42 + 0.32 * uActivity));
      }
    `,
  });
}

function createSoftGlowDot(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(255,215,130,0.75)");
  g.addColorStop(1.0, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Generates an octant-spanning helical toroidal flux coil inside the tachocline
 * (x >= 0, y >= 0, z >= 0) so visitors directly see the Omega-effect winding.
 */
function createToroidalFluxRopeGeometry(
  rBelt: number,
  latRad: number,
  twistTurns: number,
  sign: number,
  isMobile: boolean
): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const steps = isMobile ? 48 : 72;
  const ringR = rBelt * Math.cos(latRad) * R_STAR;
  const ringY = rBelt * Math.sin(latRad) * R_STAR;
  const helixR = 0.075 * R_STAR;

  // Sweep across the exposed octant (phi from 0.04 to PI/2 - 0.04)
  for (let i = 0; i <= steps; i++) {
    const frac = i / steps;
    const phi = 0.03 + frac * (Math.PI * 0.5 - 0.06);
    const twistA = sign * frac * twistTurns * TWO_PI;
    const localR = ringR + helixR * Math.cos(twistA);
    const localY = ringY + helixR * Math.sin(twistA);
    pts.push(
      new THREE.Vector3(localR * Math.cos(phi), localY, localR * Math.sin(phi))
    );
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, isMobile ? 40 : 60, 0.028, 7, false);
}

const StellarDynamo = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<number>(0);

  const [supported, setSupported] = useState(true);
  const [rotation, setRotation] = useState(1.05);
  const [convection, setConvection] = useState(1.0);
  const [diffusivity, setDiffusivity] = useState(0.45);
  const [convDepth, setConvDepth] = useState(0.30);
  const [cycleEnabled, setCycleEnabled] = useState(true);
  const [surfaceMode, setSurfaceMode] = useState<SurfaceMode>("photosphere");
  const [showFieldLines, setShowFieldLines] = useState(true);
  const [showToroidal, setShowToroidal] = useState(true);
  const [showPlasmaFlow, setShowPlasmaFlow] = useState(true);
  const [autoRotate, setAutoRotate] = useState(true);
  const [paused, setPaused] = useState(false);
  const [activePreset, setActivePreset] = useState<PresetKey | null>("solar");
  const [cycleDeg, setCycleDeg] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [infoOpen, setInfoOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );

  const paramsRef = useRef<DynamoParams>({
    rotation,
    convection,
    diffusivity,
    convDepth,
    cycleEnabled,
    surfaceMode,
    showFieldLines,
    showToroidal,
    showPlasmaFlow,
    autoRotate,
    paused,
  });

  useEffect(() => {
    paramsRef.current = {
      rotation,
      convection,
      diffusivity,
      convDepth,
      cycleEnabled,
      surfaceMode,
      showFieldLines,
      showToroidal,
      showPlasmaFlow,
      autoRotate,
      paused,
    };
  }, [
    rotation,
    convection,
    diffusivity,
    convDepth,
    cycleEnabled,
    surfaceMode,
    showFieldLines,
    showToroidal,
    showPlasmaFlow,
    autoRotate,
    paused,
  ]);

  const resetCameraFnRef = useRef<(() => void) | null>(null);
  const resetCycleFnRef = useRef<(() => void) | null>(null);

  const applyPreset = useCallback((key: PresetKey) => {
    const pr = PRESETS[key];
    setRotation(pr.rotation);
    setConvection(pr.convection);
    setDiffusivity(pr.diffusivity);
    setConvDepth(pr.convDepth);
    setCycleEnabled(pr.cycleEnabled);
    setActivePreset(key);
    resetCycleFnRef.current?.();
  }, []);

  const resetView = useCallback(() => {
    applyPreset("solar");
    setSurfaceMode("photosphere");
    setShowFieldLines(true);
    setShowToroidal(true);
    setShowPlasmaFlow(true);
    setAutoRotate(true);
    setPaused(false);
    resetCameraFnRef.current?.();
  }, [applyPreset]);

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

  // Single mount-only Three.js setup (zero scene teardowns, mobile-optimized!)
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
    renderer.toneMappingExposure = 1.05;
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#040610");

    const camera = new THREE.PerspectiveCamera(
      44,
      Math.max(1, mount.clientWidth) / Math.max(1, mount.clientHeight),
      0.1,
      200
    );

    const setInitialCamera = () => {
      const s = mount.clientWidth < mount.clientHeight ? 1.38 : 1.0;
      // Frame looking straight into the open front-upper (+X, +Y, +Z) octant!
      camera.position.set(5.4 * s, 4.1 * s, 5.7 * s);
    };
    setInitialCamera();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 4.2;
    controls.maxDistance = 20;
    controls.target.set(0, 0, 0);

    resetCameraFnRef.current = () => {
      setInitialCamera();
      controls.target.set(0, 0, 0);
      controls.update();
    };

    // Lighting for toroidal flux ropes & subtle specular depth
    scene.add(new THREE.AmbientLight("#ffffff", 0.5));
    const keyLight = new THREE.DirectionalLight("#fff1d0", 1.8);
    keyLight.position.set(8, 7, 8);
    scene.add(keyLight);

    // Subtle background starfield (single draw call)
    const starCount = isMobile ? 650 : 1200;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 55 + Math.random() * 75;
      const th = Math.random() * TWO_PI;
      const ph = Math.acos(2 * Math.random() - 1);
      starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      starPos[i * 3 + 1] = r * Math.cos(ph);
      starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: "#cfdfff",
      size: 0.35,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      sizeAttenuation: true,
    });
    scene.add(new THREE.Points(starGeo, starMat));

    const starRoot = new THREE.Group();
    scene.add(starRoot);

    // 1) 7/8th Photosphere Shell
    const photoGeo = createOctantCutawaySphere(R_STAR, isMobile ? 36 : 56, isMobile ? 48 : 72);
    const photoMat = createPhotosphereShader();
    const photoMesh = new THREE.Mesh(photoGeo, photoMat);
    starRoot.add(photoMesh);

    // 2) Three Quarter-Disc Cutaway Walls Sealing the Exposed Octant
    const interiorMat = createInteriorCutawayShader();
    const discSegsR = isMobile ? 16 : 24;
    const discSegsA = isMobile ? 20 : 32;
    const wallXYGeo = createQuarterDiscGeometry(R_STAR, "xy", discSegsR, discSegsA);
    const wallYZGeo = createQuarterDiscGeometry(R_STAR, "yz", discSegsR, discSegsA);
    const wallXZGeo = createQuarterDiscGeometry(R_STAR, "xz", discSegsR, discSegsA);

    const wallXY = new THREE.Mesh(wallXYGeo, interiorMat);
    const wallYZ = new THREE.Mesh(wallYZGeo, interiorMat);
    const wallXZ = new THREE.Mesh(wallXZGeo, interiorMat);
    starRoot.add(wallXY, wallYZ, wallXZ);

    // Subtle rotation-axis indicator (North pole arrow)
    const axisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -R_STAR * 1.25, 0),
      new THREE.Vector3(0, R_STAR * 1.32, 0),
    ]);
    const axisMat = new THREE.LineBasicMaterial({
      color: "#ffffff",
      transparent: true,
      opacity: 0.25,
    });
    starRoot.add(new THREE.Line(axisGeo, axisMat));

    // Soft atmospheric/coronal halo
    const coronaGeo = new THREE.SphereGeometry(R_STAR * 1.13, 36, 36);
    const coronaMat = createCoronaGlowShader();
    const coronaMesh = new THREE.Mesh(coronaGeo, coronaMat);
    starRoot.add(coronaMesh);

    // 3) Internal Toroidal Flux Coils inside the Open Octant (Omega-effect!)
    const toroidalGroup = new THREE.Group();
    starRoot.add(toroidalGroup);
    const toroidalMatPos = new THREE.MeshStandardMaterial({
      color: "#ff9b3d",
      emissive: "#ff4800",
      emissiveIntensity: 0.85,
      roughness: 0.3,
      metalness: 0.4,
      transparent: true,
      opacity: 0.9,
    });
    const toroidalMatNeg = new THREE.MeshStandardMaterial({
      color: "#4ed4ff",
      emissive: "#0088ff",
      emissiveIntensity: 0.85,
      roughness: 0.3,
      metalness: 0.4,
      transparent: true,
      opacity: 0.9,
    });

    const toroidalMeshA = new THREE.Mesh(
      createToroidalFluxRopeGeometry(0.74, 0.38, 3.5, 1, isMobile),
      toroidalMatPos
    );
    const toroidalMeshB = new THREE.Mesh(
      createToroidalFluxRopeGeometry(0.79, 0.22, 4.0, 1, isMobile),
      toroidalMatPos
    );
    toroidalGroup.add(toroidalMeshA, toroidalMeshB);

    // 4) 3D Internal Convective + Helical Plasma Flow Tracers inside the Open Octant
    const tracerCount = isMobile ? 140 : 240;
    const tracerPos = new Float32Array(tracerCount * 3);
    const tracerCol = new Float32Array(tracerCount * 3);

    interface PlasmaTracer {
      rFrac: number; // 0..1 across convection zone depth
      lat: number; // 0.05..PI/2 - 0.05 (inside open octant y > 0)
      phi: number; // 0.05..PI/2 - 0.05 (inside open octant x > 0, z > 0)
      cellPhase: number;
      speed: number;
      upflow: boolean;
    }

    const tracers: PlasmaTracer[] = [];
    for (let i = 0; i < tracerCount; i++) {
      tracers.push({
        rFrac: Math.random(),
        lat: 0.06 + Math.random() * (Math.PI * 0.5 - 0.14),
        phi: 0.06 + Math.random() * (Math.PI * 0.5 - 0.14),
        cellPhase: Math.random() * TWO_PI,
        speed: 0.35 + Math.random() * 0.55,
        upflow: i % 2 === 0,
      });
    }

    const tracerGeo = new THREE.BufferGeometry();
    tracerGeo.setAttribute("position", new THREE.BufferAttribute(tracerPos, 3));
    tracerGeo.setAttribute("color", new THREE.BufferAttribute(tracerCol, 3));
    const glowDot = createSoftGlowDot();
    const tracerMat = new THREE.PointsMaterial({
      size: isMobile ? 0.14 : 0.12,
      map: glowDot,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const tracerPoints = new THREE.Points(tracerGeo, tracerMat);
    starRoot.add(tracerPoints);

    // 5) Divergence-Free External Multipole Coronal Field Lines (RK2 traced)
    const fieldGroup = new THREE.Group();
    starRoot.add(fieldGroup);

    // Seed points evenly distributed over stellar surface (avoiding exact poles)
    const seeds: THREE.Vector3[] = [];
    const latBands = isMobile ? [-62, -32, 0, 32, 62] : [-68, -42, -16, 16, 42, 68];
    latBands.forEach((deg, bandIdx) => {
      const lat = (deg * Math.PI) / 180;
      const nLon = Math.abs(deg) > 55 ? 6 : isMobile ? 8 : 10;
      const offset = (bandIdx % 2) * (Math.PI / nLon);
      for (let k = 0; k < nLon; k++) {
        const phi = offset + (k / nLon) * TWO_PI;
        seeds.push(
          new THREE.Vector3(
            Math.cos(lat) * Math.cos(phi),
            Math.sin(lat),
            Math.cos(lat) * Math.sin(phi)
          )
        );
      }
    });

    const maxLinePts = isMobile ? 44 : 58;
    const fieldLineMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const fieldLines: THREE.Line[] = seeds.map(() => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(maxLinePts * 3), 3)
      );
      geo.setAttribute(
        "color",
        new THREE.BufferAttribute(new Float32Array(maxLinePts * 3), 3)
      );
      geo.setDrawRange(0, 0);
      const line = new THREE.Line(geo, fieldLineMat);
      fieldGroup.add(line);
      return line;
    });

    // Scratch vectors for zero-GC RK2 field-line tracing
    const bVec = new THREE.Vector3();
    const bMid = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const colOut = new THREE.Color("#ff7438"); // outward (+B_r) polarity
    const colIn = new THREE.Color("#3dc8ff"); // inward (-B_r) polarity
    const colMid = new THREE.Color("#ffe394"); // closed apex neutral
    const colOpen = new THREE.Color("#88b8ff"); // open stellar-wind line
    const tmpCol = new THREE.Color();

    const rebuildFieldLines = (st: DynamoState) => {
      const stepBase = isMobile ? 0.115 : 0.088;

      for (let sIdx = 0; sIdx < seeds.length; sIdx++) {
        const seed = seeds[sIdx];
        const line = fieldLines[sIdx];
        const posArr = line.geometry.attributes.position.array as Float32Array;
        const colArr = line.geometry.attributes.color.array as Float32Array;

        // Evaluate B at seed to decide outward direction (always trace OUT of star surface)
        evalMagneticField(seed.x, seed.y, seed.z, st, bVec);
        const bMag0 = bVec.length();
        const br0 = bVec.dot(seed);

        if (bMag0 < 0.025 || Math.abs(br0) < 0.015) {
          line.geometry.setDrawRange(0, 0);
          continue;
        }

        const traceSign = br0 >= 0 ? 1 : -1;
        pos.copy(seed).multiplyScalar(1.005);

        let count = 0;
        let isOpen = false;
        const rStore: number[] = [];

        for (let step = 0; step < maxLinePts; step++) {
          posArr[count * 3] = pos.x * R_STAR;
          posArr[count * 3 + 1] = pos.y * R_STAR;
          posArr[count * 3 + 2] = pos.z * R_STAR;

          // Store normalized radial polarity (-1..+1) along line for coloring
          evalMagneticField(pos.x, pos.y, pos.z, st, bVec);
          const mag = bVec.length();
          if (mag < 1e-5) break;
          const rCur = pos.length();
          const brNorm = (bVec.x * pos.x + bVec.y * pos.y + bVec.z * pos.z) / (mag * Math.max(rCur, 1e-4));
          rStore.push(brNorm);
          count++;

          // Adaptive step grows gently with radius
          const ds = stepBase * Math.min(2.2, 0.72 + 0.35 * rCur) * traceSign;

          // RK2 midpoint step along unit field vector
          const invM = 1.0 / mag;
          mid.set(
            pos.x + bVec.x * invM * (0.5 * ds),
            pos.y + bVec.y * invM * (0.5 * ds),
            pos.z + bVec.z * invM * (0.5 * ds)
          );
          evalMagneticField(mid.x, mid.y, mid.z, st, bMid);
          const magMid = bMid.length();
          if (magMid < 1e-5) break;
          const invMid = 1.0 / magMid;

          pos.x += bMid.x * invMid * ds;
          pos.y += bMid.y * invMid * ds;
          pos.z += bMid.z * invMid * ds;

          const rNext = pos.length();
          if (rNext < 0.99 && step > 2) {
            // Re-entered stellar photosphere -> closed magnetic loop!
            if (count < maxLinePts) {
              pos.normalize();
              posArr[count * 3] = pos.x * R_STAR;
              posArr[count * 3 + 1] = pos.y * R_STAR;
              posArr[count * 3 + 2] = pos.z * R_STAR;
              rStore.push(-brNorm);
              count++;
            }
            break;
          }
          if (rNext > R_SOURCE) {
            isOpen = true;
            break;
          }
        }

        if (count < 4) {
          line.geometry.setDrawRange(0, 0);
          continue;
        }

        // Color vertices smoothly by polarity (Red = +Br, Gold = apex, Blue = -Br) or pale cyan if open
        for (let k = 0; k < count; k++) {
          const frac = k / Math.max(count - 1, 1);
          if (isOpen) {
            const footCol = br0 >= 0 ? colOut : colIn;
            tmpCol.copy(footCol).lerp(colOpen, Math.min(1, frac * 1.4));
            const fade = 1.0 - 0.65 * frac * frac;
            colArr[k * 3] = tmpCol.r * fade;
            colArr[k * 3 + 1] = tmpCol.g * fade;
            colArr[k * 3 + 2] = tmpCol.b * fade;
          } else {
            const pVal = rStore[k] ?? 0;
            if (pVal >= 0) {
              tmpCol.copy(colMid).lerp(colOut, Math.min(1, pVal * 1.15));
            } else {
              tmpCol.copy(colMid).lerp(colIn, Math.min(1, -pVal * 1.15));
            }
            colArr[k * 3] = tmpCol.r;
            colArr[k * 3 + 1] = tmpCol.g;
            colArr[k * 3 + 2] = tmpCol.b;
          }
        }

        line.geometry.setDrawRange(0, count);
        line.geometry.attributes.position.needsUpdate = true;
        line.geometry.attributes.color.needsUpdate = true;
      }
    };

    let cyclePhase = 0.28; // Start near tilted solar-active dipole phase
    resetCycleFnRef.current = () => {
      cyclePhase = 0.28;
      setCycleDeg(Math.round((cyclePhase * 180) / Math.PI));
    };

    let lastRebuildSig = "";
    let lastCycleRebuildPhase = -999;
    let lastToroidalRebuildPhase = -999;
    let lastHudSync = 0;

    const initialState = computeDynamoState(paramsRef.current, cyclePhase);
    rebuildFieldLines(initialState);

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

    const animate = (now: number) => {
      animRef.current = requestAnimationFrame(animate);
      if (document.hidden) {
        lastNow = now;
        return;
      }

      const dtSec = Math.min((now - lastNow) / 1000, 0.05);
      lastNow = now;

      const p = paramsRef.current;

      if (!p.paused) {
        simTime += dtSec;
        if (p.autoRotate) {
          starRoot.rotation.y += dtSec * 0.11;
        }
        if (p.cycleEnabled) {
          // Cycle angular rate scales gently with dynamo frequency (~ rotation^0.5)
          cyclePhase = (cyclePhase + dtSec * (0.28 + 0.12 * Math.sqrt(p.rotation))) % TWO_PI;
          if (now - lastHudSync > 140) {
            setCycleDeg(Math.round((cyclePhase * 180) / Math.PI));
            lastHudSync = now;
          }
        }
      }

      const st = computeDynamoState(p, cyclePhase);

      // Update photosphere & ZDI magnetogram shader uniforms
      photoMat.uniforms.uTime.value = simTime;
      photoMat.uniforms.uConvection.value = p.convection;
      photoMat.uniforms.uRotation.value = p.rotation;
      photoMat.uniforms.uMagnetogram.value = p.surfaceMode === "magnetogram" ? 1.0 : 0.0;
      photoMat.uniforms.uG10.value = st.g10;
      photoMat.uniforms.uG11.value = st.g11;
      photoMat.uniforms.uG20.value = st.g20;
      photoMat.uniforms.uG22.value = st.g22;
      photoMat.uniforms.uG30.value = st.g30;
      photoMat.uniforms.uG32.value = st.g32;

      // Update cutaway interior wall shader uniforms
      interiorMat.uniforms.uTime.value = simTime;
      interiorMat.uniforms.uRTach.value = st.rTach;
      interiorMat.uniforms.uConvection.value = p.convection;
      interiorMat.uniforms.uRo.value = st.ro;
      interiorMat.uniforms.uToroidalStrength.value = st.toroidalStrength;
      interiorMat.uniforms.uToroidalLat.value = st.toroidalLat;
      interiorMat.uniforms.uToroidalSign.value = st.toroidalSign;

      coronaMat.uniforms.uActivity.value = st.ampSat;

      // Rebuild divergence-free field lines when sliders change or periodically during active cycle
      const paramSig = `${p.rotation.toFixed(2)}_${p.convection.toFixed(2)}_${p.diffusivity.toFixed(2)}_${p.convDepth.toFixed(2)}_${p.cycleEnabled ? 1 : 0}`;
      const paramsChanged = paramSig !== lastRebuildSig;
      const cycleMoved = p.cycleEnabled && Math.abs(cyclePhase - lastCycleRebuildPhase) > 0.065;
      if (paramsChanged || cycleMoved) {
        rebuildFieldLines(st);
        lastRebuildSig = paramSig;
        lastCycleRebuildPhase = cyclePhase;
      }

      // Update internal toroidal flux coils when tachocline/params or cycle moves meaningfully
      const torMoved =
        paramsChanged ||
        (p.cycleEnabled && Math.abs(cyclePhase - lastToroidalRebuildPhase) > 0.14) ||
        lastToroidalRebuildPhase < -100;
      if (torMoved) {
        const rBelt = Math.min(0.88, Math.max(st.rTach + 0.04, 0.44));
        const turns = 1.8 + 2.6 * Math.min(p.rotation, 2.5);
        toroidalMeshA.geometry.dispose();
        toroidalMeshA.geometry = createToroidalFluxRopeGeometry(
          rBelt,
          st.toroidalLat,
          turns,
          st.toroidalSign,
          isMobile
        );
        toroidalMeshB.geometry.dispose();
        toroidalMeshB.geometry = createToroidalFluxRopeGeometry(
          Math.min(0.92, rBelt + 0.065),
          Math.max(0.10, st.toroidalLat - 0.15),
          turns * 1.1,
          st.toroidalSign,
          isMobile
        );
        lastToroidalRebuildPhase = cyclePhase;
      }

      const activeTorMat = st.toroidalSign >= 0 ? toroidalMatPos : toroidalMatNeg;
      toroidalMeshA.material = activeTorMat;
      toroidalMeshB.material = activeTorMat;
      activeTorMat.opacity = Math.min(0.95, 0.15 + 0.85 * st.toroidalStrength);
      const torScale = 0.65 + 0.55 * st.toroidalStrength;
      toroidalGroup.visible = p.showToroidal && st.toroidalStrength > 0.10;
      toroidalMeshA.scale.setScalar(1.0);
      toroidalMeshB.scale.setScalar(torScale > 0.8 ? 1.0 : 0.96);

      fieldGroup.visible = p.showFieldLines;
      tracerPoints.visible = p.showPlasmaFlow;

      // Animate 3D convective + Coriolis helical plasma tracers inside the open octant
      if (p.showPlasmaFlow && !p.paused) {
        const posArr = tracerGeo.attributes.position.array as Float32Array;
        const colArr = tracerGeo.attributes.color.array as Float32Array;
        const rMin = Math.max(st.rTach + 0.03, 0.14);
        const rSpan = Math.max(0.95 - rMin, 0.12);
        // Differential rotation direction: solar-like (fast equator) for Ro < 0.35, anti-solar above
        const diffSign = st.ro < 0.35 ? 1 : -0.6;

        for (let i = 0; i < tracerCount; i++) {
          const tr = tracers[i];
          const vConv = tr.speed * (0.4 + 0.65 * p.convection);
          tr.rFrac += (tr.upflow ? 1 : -1) * vConv * 0.42 * dtSec;
          if (tr.rFrac > 1) {
            tr.rFrac = 1;
            tr.upflow = false;
          } else if (tr.rFrac < 0) {
            tr.rFrac = 0;
            tr.upflow = true;
          }

          // Meridional poleward drift near surface, equatorward return near tachocline
          const meridDir = tr.rFrac > 0.5 ? 1 : -1;
          tr.lat += meridDir * 0.16 * p.convection * dtSec;
          if (tr.lat > Math.PI * 0.5 - 0.08) {
            tr.lat = Math.PI * 0.5 - 0.08;
            tr.upflow = false;
          } else if (tr.lat < 0.06) {
            tr.lat = 0.06;
            tr.upflow = true;
          }

          // Azimuthal differential rotation inside the octant (wraps cleanly at octant walls)
          const omegaLocal = 0.25 * p.rotation * (1.0 - 0.45 * diffSign * Math.sin(tr.lat) ** 2);
          tr.phi += omegaLocal * dtSec;
          if (tr.phi > Math.PI * 0.5 - 0.06) tr.phi = 0.06;
          if (tr.phi < 0.06) tr.phi = Math.PI * 0.5 - 0.06;

          // Helical Coriolis swirl (alpha-effect eddy)
          const swirlAngle = simTime * (2.5 + 2.2 * p.rotation) + tr.cellPhase;
          const swirlAmp = 0.025 * Math.min(p.rotation, 2.2) * R_STAR;

          const r = (rMin + tr.rFrac * rSpan) * R_STAR;
          const cosL = Math.cos(tr.lat);
          const sinL = Math.sin(tr.lat);
          const cosP = Math.cos(tr.phi);
          const sinP = Math.sin(tr.phi);

          const x = Math.max(0.06, r * cosL * cosP + swirlAmp * Math.cos(swirlAngle));
          const y = Math.max(0.06, r * sinL + swirlAmp * Math.sin(swirlAngle));
          const z = Math.max(0.06, r * cosL * sinP - swirlAmp * Math.sin(swirlAngle));

          posArr[i * 3] = x;
          posArr[i * 3 + 1] = y;
          posArr[i * 3 + 2] = z;

          // Hot rising upflows glow bright yellow-white; cool sinking plumes glow deep amber-red
          if (tr.upflow) {
            colArr[i * 3] = 1.0;
            colArr[i * 3 + 1] = 0.90;
            colArr[i * 3 + 2] = 0.55;
          } else {
            colArr[i * 3] = 0.95;
            colArr[i * 3 + 1] = 0.36;
            colArr[i * 3 + 2] = 0.14;
          }
        }
        tracerGeo.attributes.position.needsUpdate = true;
        tracerGeo.attributes.color.needsUpdate = true;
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

      starGeo.dispose();
      starMat.dispose();
      photoGeo.dispose();
      photoMat.dispose();
      wallXYGeo.dispose();
      wallYZGeo.dispose();
      wallXZGeo.dispose();
      interiorMat.dispose();
      axisGeo.dispose();
      axisMat.dispose();
      coronaGeo.dispose();
      coronaMat.dispose();
      toroidalMeshA.geometry.dispose();
      toroidalMeshB.geometry.dispose();
      toroidalMatPos.dispose();
      toroidalMatNeg.dispose();
      tracerGeo.dispose();
      tracerMat.dispose();
      glowDot.dispose();
      fieldLines.forEach((l) => l.geometry.dispose());
      fieldLineMat.dispose();

      renderer.dispose();
      if (mount.contains(renderer.domElement)) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Compute live HUD diagnostics for current slider + cycle phase
  const liveState = computeDynamoState(
    {
      rotation,
      convection,
      diffusivity,
      convDepth,
      cycleEnabled,
      surfaceMode,
      showFieldLines,
      showToroidal,
      showPlasmaFlow,
      autoRotate,
      paused,
    },
    (cycleDeg * Math.PI) / 180
  );

  const cycleLabel = !cycleEnabled
    ? "Steady State"
    : cycleDeg < 45 || cycleDeg >= 315
    ? "Min (+Poloidal)"
    : cycleDeg < 135
    ? "Max (+Toroidal)"
    : cycleDeg < 225
    ? "Min (−Poloidal)"
    : "Max (−Toroidal)";

  if (!supported) {
    return (
      <div className="flex items-center justify-center w-full h-[78vh] min-h-[460px] bg-[#040610] text-white/60">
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
      className={`relative w-full overflow-hidden bg-[#040610] select-none ${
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
        className="absolute top-3.5 left-11 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/55 backdrop-blur-md border border-white/10 text-white/65 hover:text-white hover:border-white/25 text-[11px] tracking-wider uppercase transition-colors z-20"
      >
        <ArrowLeft size={13} />
        Back
      </Link>

      <div className="hidden sm:flex items-center gap-2 absolute top-3.5 left-1/2 -translate-x-1/2 bg-black/60 border border-white/10 backdrop-blur-md rounded-full px-4 py-1.5 text-white/75 text-[11px] tracking-wide z-20 whitespace-nowrap">
        <span>Stellar Dynamo</span>
        <span className="text-white/25">·</span>
        <span className={liveState.regimeColor}>{liveState.regime}</span>
      </div>

      {/* Top-Right Quick Actions */}
      <div className="absolute top-3.5 right-3.5 flex items-center gap-1.5 z-20">
        <button
          onClick={() => setPaused((v) => !v)}
          title={paused ? "Resume simulation" : "Pause simulation"}
          className="p-2 rounded-lg bg-black/60 border border-white/10 backdrop-blur-md text-white/70 hover:text-white hover:border-white/25 transition-colors"
        >
          {paused ? <Play size={14} /> : <Pause size={14} />}
        </button>
        <button
          onClick={resetView}
          title="Reset view"
          className="p-2 rounded-lg bg-black/60 border border-white/10 backdrop-blur-md text-white/70 hover:text-white hover:border-white/25 transition-colors"
        >
          <RotateCcw size={14} />
        </button>
        <button
          onClick={() => setInfoOpen((v) => !v)}
          title="Physics notes"
          className={`p-2 rounded-lg border backdrop-blur-md transition-colors ${
            infoOpen
              ? "bg-white/15 border-white/25 text-white"
              : "bg-black/60 border-white/10 text-white/70 hover:text-white"
          }`}
        >
          <Info size={14} />
        </button>
        <button
          onClick={toggleFullscreen}
          title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          className="p-2 rounded-lg bg-black/60 border border-white/10 backdrop-blur-md text-white/70 hover:text-white hover:border-white/25 transition-colors"
        >
          {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>

      {/* Collapsible Controls Panel */}
      {!panelOpen ? (
        <button
          onClick={() => setPanelOpen(true)}
          className="absolute top-14 left-3.5 flex items-center gap-2 px-3 py-2 rounded-xl bg-black/70 border border-white/15 backdrop-blur-md text-white/85 hover:text-white text-xs z-20 transition-colors"
        >
          <SlidersHorizontal size={13} />
          <span>Controls</span>
        </button>
      ) : (
        <div className="absolute top-14 left-3.5 bg-black/75 border border-white/15 backdrop-blur-md rounded-2xl p-4 space-y-3 text-white/80 text-xs z-20 w-[258px] max-h-[calc(100%-5rem)] overflow-y-auto shadow-2xl">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-serif text-white tracking-wide">
              Stellar Dynamo
            </h3>
            <button
              onClick={() => setPanelOpen(false)}
              aria-label="Collapse controls"
              className="text-white/45 hover:text-white transition-colors p-0.5"
            >
              <X size={14} />
            </button>
          </div>

          {/* Stellar Regime Presets */}
          <div className="grid grid-cols-2 gap-1">
            {(Object.keys(PRESETS) as PresetKey[]).map((key) => (
              <button
                key={key}
                onClick={() => applyPreset(key)}
                className={`px-2 py-1 rounded-lg text-[10px] tracking-wide border transition-colors ${
                  activePreset === key
                    ? "bg-amber-400/20 border-amber-300/50 text-amber-100"
                    : "bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10"
                }`}
              >
                {PRESETS[key].label}
              </button>
            ))}
          </div>

          {/* Surface Visualization Switcher (zero extra GPU cost) */}
          <div className="grid grid-cols-2 gap-1">
            {(
              [
                { id: "photosphere", label: "Photosphere" },
                { id: "magnetogram", label: "ZDI Map (Br)" },
              ] as { id: SurfaceMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                onClick={() => setSurfaceMode(opt.id)}
                className={`px-2 py-1 rounded-lg text-[10px] tracking-wide border transition-colors ${
                  surfaceMode === opt.id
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
            <span className="text-white/70">Rotation Ω</span>
            <input
              type="range"
              min="0.2"
              max="3.0"
              step="0.05"
              value={rotation}
              onChange={(e) => {
                setActivePreset(null);
                setRotation(parseFloat(e.target.value));
              }}
              className="w-24 accent-amber-400"
            />
            <span className="w-10 text-right tabular-nums text-[11px]">
              {rotation.toFixed(2)}
            </span>
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="text-white/70">Convection u_c</span>
            <input
              type="range"
              min="0.2"
              max="2.5"
              step="0.05"
              value={convection}
              onChange={(e) => {
                setActivePreset(null);
                setConvection(parseFloat(e.target.value));
              }}
              className="w-24 accent-amber-400"
            />
            <span className="w-10 text-right tabular-nums text-[11px]">
              {convection.toFixed(2)}
            </span>
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="text-white/70">Diffusivity η</span>
            <input
              type="range"
              min="0.15"
              max="2.5"
              step="0.05"
              value={diffusivity}
              onChange={(e) => {
                setActivePreset(null);
                setDiffusivity(parseFloat(e.target.value));
              }}
              className="w-24 accent-amber-400"
            />
            <span className="w-10 text-right tabular-nums text-[11px]">
              {diffusivity.toFixed(2)}
            </span>
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="text-white/70">Conv. Depth</span>
            <input
              type="range"
              min="0.20"
              max="1.00"
              step="0.02"
              value={convDepth}
              onChange={(e) => {
                setActivePreset(null);
                setConvDepth(parseFloat(e.target.value));
              }}
              className="w-24 accent-amber-400"
            />
            <span className="w-10 text-right tabular-nums text-[11px]">
              {Math.round(convDepth * 100)}%
            </span>
          </label>

          <div className="h-px bg-white/10" />

          <div className="space-y-1.5">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Hale dynamo cycle</span>
              <input
                type="checkbox"
                checked={cycleEnabled}
                onChange={(e) => setCycleEnabled(e.target.checked)}
                className="accent-amber-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Coronal field lines</span>
              <input
                type="checkbox"
                checked={showFieldLines}
                onChange={(e) => setShowFieldLines(e.target.checked)}
                className="accent-amber-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Toroidal flux ropes</span>
              <input
                type="checkbox"
                checked={showToroidal}
                onChange={(e) => setShowToroidal(e.target.checked)}
                className="accent-amber-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Internal plasma flow</span>
              <input
                type="checkbox"
                checked={showPlasmaFlow}
                onChange={(e) => setShowPlasmaFlow(e.target.checked)}
                className="accent-amber-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Auto-rotate</span>
              <input
                type="checkbox"
                checked={autoRotate}
                onChange={(e) => setAutoRotate(e.target.checked)}
                className="accent-amber-400"
              />
            </label>
          </div>

          {/* Live Dimensionless MHD Diagnostics */}
          <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2 text-[10px] space-y-1.5 text-white/60 tabular-nums">
            <div className="flex justify-between">
              <span>Rossby Number (Ro)</span>
              <span className="text-white/90">{liveState.ro.toFixed(3)}</span>
            </div>
            <div className="flex justify-between">
              <span>Mag. Reynolds (Rm)</span>
              <span className={liveState.rm > RM_CRIT ? "text-emerald-300" : "text-rose-300"}>
                {Math.round(liveState.rm)}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Tachocline (r_t/R★)</span>
              <span className="text-white/90">
                {liveState.rTach < 0.03 ? "None (Full)" : liveState.rTach.toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Cycle Phase</span>
              <span className="text-amber-200/90">{cycleLabel}</span>
            </div>
            <div className="space-y-1 pt-0.5">
              <div className="flex justify-between">
                <span>Dipolarity (f_dip)</span>
                <span className="text-white/90">{Math.round(liveState.fDip * 100)}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-rose-400 via-amber-300 to-sky-400 transition-all duration-150"
                  style={{ width: `${Math.round(liveState.fDip * 100)}%` }}
                />
              </div>
            </div>
          </div>

          <p className="text-[10px] text-white/35">
            Drag to orbit · scroll / pinch to zoom
          </p>
        </div>
      )}

      {/* Physics Info Card */}
      {infoOpen && (
        <div className="absolute bottom-3.5 right-3.5 bg-black/75 border border-white/15 backdrop-blur-md rounded-2xl p-3.5 text-white/65 text-[11px] z-20 max-w-[285px] leading-relaxed shadow-2xl">
          <div className="flex items-start justify-between gap-2 mb-1">
            <span className="text-white/90 font-serif text-xs">
              Hydromagnetic Stellar Dynamo
            </span>
            <button
              onClick={() => setInfoOpen(false)}
              aria-label="Close info"
              className="text-white/40 hover:text-white transition-colors"
            >
              <X size={12} />
            </button>
          </div>
          Differential rotation at the tachocline shears poloidal field into
          buried toroidal flux ropes (Ω-effect), while Coriolis-twisted
          convection regenerates poloidal loops (α-effect). Increasing the
          Rossby number Ro drives the transition from organized dipoles to
          tangled multipolar topologies.
        </div>
      )}
    </div>
  );
};

export default StellarDynamo;
