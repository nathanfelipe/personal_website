import { useEffect, useRef, useState, useCallback } from "react";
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

const VERTEX_SHADER = `
attribute vec2 aVertexPosition;
void main() {
  gl_Position = vec4(aVertexPosition, 0.0, 1.0);
}
`;

function buildFragmentShader(maxSteps: number): string {
  return `
precision highp float;

const float PI = 3.14159265359;
const float TWO_PI = 6.28318530718;
const int MAX_STEPS = ${maxSteps};

uniform float uTime;
uniform vec2 uResolution;
uniform vec3 uCameraPosition;
uniform vec3 uCameraLookAt;
uniform vec3 uCameraUp;
uniform float uDiskIntensity;
uniform float uDopplerStrength;
uniform float uSpinRate;
uniform float uShowStars;
uniform float uShowGrid;
uniform float uShowJets;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// 3-octave FBM kept lightweight for mobile GPUs
float fbm2(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += amp * valueNoise2(p);
    p = rot * p * 2.07 + vec2(13.1, 7.7);
    amp *= 0.5;
  }
  return v;
}

// Physical blackbody-inspired color ramp (t in [0, 1.6])
vec3 blackbodyColor(float t) {
  vec3 c0 = vec3(0.32, 0.03, 0.01); // cool outer dark red
  vec3 c1 = vec3(0.95, 0.24, 0.04); // deep orange
  vec3 c2 = vec3(1.00, 0.64, 0.18); // warm amber/gold
  vec3 c3 = vec3(1.00, 0.94, 0.80); // white-hot
  vec3 c4 = vec3(0.76, 0.88, 1.00); // Doppler-blueshifted hot plasma

  if (t < 0.35) {
    return mix(c0, c1, clamp(t / 0.35, 0.0, 1.0));
  } else if (t < 0.72) {
    return mix(c1, c2, (t - 0.35) / 0.37);
  } else if (t < 1.12) {
    return mix(c2, c3, (t - 0.72) / 0.40);
  } else {
    return mix(c3, c4, clamp((t - 1.12) / 0.55, 0.0, 1.0));
  }
}

// Background starfield + optional gravitational lensing coordinate grid
vec3 backgroundSky(vec3 dir) {
  vec3 col = vec3(0.0);
  vec3 d = normalize(dir);

  if (uShowStars > 0.5) {
    // 3D cubemap-free spherical cell starfield (no polar seam artifacts)
    vec3 gridA = d * 130.0;
    vec3 cellA = floor(gridA);
    vec3 fracA = fract(gridA) - 0.5;
    float rndA = hash13(cellA);
    if (rndA > 0.955) {
      vec3 jitter = vec3(
        hash13(cellA + 1.1),
        hash13(cellA + 2.3),
        hash13(cellA + 3.7)
      ) - 0.5;
      float dist = length(fracA - jitter * 0.55);
      float bright = smoothstep(0.24, 0.02, dist) * (0.6 + 1.8 * fract(rndA * 47.0));
      vec3 tint = mix(vec3(0.68, 0.82, 1.0), vec3(1.0, 0.84, 0.62), hash13(cellA + 9.4));
      col += tint * bright;
    }

    vec3 gridB = d * 240.0 + 19.3;
    vec3 cellB = floor(gridB);
    vec3 fracB = fract(gridB) - 0.5;
    float rndB = hash13(cellB);
    if (rndB > 0.968) {
      float dist = length(fracB);
      float bright = smoothstep(0.28, 0.03, dist) * 0.85;
      col += vec3(0.82, 0.88, 1.0) * bright;
    }

    // Subtle galactic plane band so lensing distortion is visible even between stars
    vec3 galDir = normalize(vec3(d.x * 0.85 - d.y * 0.52, d.x * 0.52 + d.y * 0.85, d.z));
    float galY = galDir.y * 4.2;
    float band = exp(-(galY * galY));
    float dust = fbm2(vec2(atan(galDir.z, galDir.x) * 2.5, galDir.y * 5.0));
    col += band * (0.045 + 0.07 * dust) * vec3(0.32, 0.44, 0.72);
  }

  if (uShowGrid > 0.5) {
    float lon = atan(d.z, d.x);
    float lat = asin(clamp(d.y, -1.0, 1.0));
    float lonLines = abs(fract(lon / (PI / 12.0) + 0.5) - 0.5);
    float latLines = abs(fract(lat / (PI / 12.0) + 0.5) - 0.5);
    // Keep line thickness visually uniform near poles
    float cosLat = max(cos(lat), 0.15);
    float gx = smoothstep(0.032 / cosLat, 0.0, lonLines);
    float gy = smoothstep(0.032, 0.0, latLines);
    float equator = smoothstep(0.014, 0.0, abs(lat));
    float gridIntensity = max(gx, gy) * 0.34 + equator * 0.28;
    col += vec3(0.22, 0.65, 1.0) * gridIntensity;
  }

  return col;
}

// Evaluate accretion disk emission & opacity at equatorial plane hit (r_s = 1 units)
vec4 sampleAccretionDisk(vec3 hitPos, vec3 rayDir) {
  float r = length(hitPos.xz);
  float rInner = 2.65; // ISCO at 3.0 r_s with soft plunging-region inner taper
  float rOuter = 14.5;

  if (r < rInner || r > rOuter) return vec4(0.0);

  // Smooth radial envelope peaking slightly outside the ISCO (r ~ 3.8 r_s)
  float innerFade = smoothstep(rInner, 3.25, r);
  float outerFade = smoothstep(rOuter, 7.0, r);
  float radialProfile = innerFade * outerFade * pow(3.2 / max(r, 3.0), 1.35);

  // Seamless sheared spiral plasma structure (no atan branch seam!)
  float angle = atan(hitPos.z, hitPos.x);
  // Keplerian differential rotation: inner plasma orbits much faster
  float omega = 1.85 * pow(3.0 / r, 1.35);
  float rotAngle = angle - uTime * uSpinRate * omega;
  float spiralPhase = rotAngle + 3.8 * log(r);

  // Map polar ring coordinates smoothly via cos/sin to eliminate discontinuity
  vec2 ringCoord1 = vec2(cos(spiralPhase), sin(spiralPhase)) * (1.8 + 0.45 * r);
  vec2 ringCoord2 = vec2(cos(rotAngle * 2.0 + 6.0 * log(r)), sin(rotAngle * 2.0 + 6.0 * log(r))) * 2.2;

  float n1 = fbm2(ringCoord1 + vec2(r * 0.9, -uTime * 0.18 * uSpinRate));
  float n2 = valueNoise2(ringCoord2 + vec2(r * 2.1, uTime * 0.25 * uSpinRate));

  // Fine concentric MRI filamentation rings
  float rings = 0.62 + 0.38 * sin(r * 4.4 + n1 * 4.5 - uTime * 0.7 * uSpinRate);
  float filaments = mix(0.45, 1.45, n1) * (0.72 + 0.5 * n2) * rings;

  // Relativistic Keplerian velocity in Schwarzschild metric: v/c = sqrt(1 / (2*(r - 1)))
  float beta = clamp(sqrt(0.5 / max(r - 1.0, 0.85)), 0.0, 0.56);
  float gamma = inversesqrt(max(1.0 - beta * beta, 0.1));

  // Counter-clockwise orbital tangent vector in XZ plane
  vec3 tangent = normalize(vec3(-hitPos.z, 0.0, hitPos.x));
  // Photon emitted toward camera travels in -rayDir
  float cosTheta = dot(tangent, -normalize(rayDir));

  // Combined gravitational redshift & relativistic Doppler factor g = nu_obs / nu_emit
  float gravRedshift = sqrt(max(1.0 - 1.0 / r, 0.08));
  float doppler = 1.0 / (gamma * (1.0 - beta * cosTheta * uDopplerStrength));
  float gFactor = gravRedshift * doppler;

  // Specific intensity transforms as I_obs ~ g^3..g^4 (soft-clamped for pleasing dynamic range)
  float beaming = pow(clamp(gFactor, 0.32, 2.05), 3.1);

  // Temperature decreases outward and shifts with gFactor
  float baseTemp = pow(3.1 / max(r, 2.9), 0.72) * (0.72 + 0.52 * n1);
  float obsTemp = baseTemp * mix(1.0, gFactor, 0.72);

  vec3 color = blackbodyColor(obsTemp);
  // Subtle incandescent hot knots inside bright spiral arms
  float hotCore = smoothstep(0.72, 1.0, n1 * n2 * 1.45) * innerFade;
  color = mix(color, vec3(1.0, 0.97, 0.90), hotCore * 0.5);

  float emission = radialProfile * filaments * beaming * uDiskIntensity * 1.45;
  float alpha = clamp(radialProfile * (0.55 + 0.55 * n1) * uDiskIntensity * 0.88, 0.0, 0.94);

  return vec4(color * emission, alpha);
}

// Optional collimated relativistic synchrotron jets along +-Y spin axis
vec3 sampleRelativisticJet(vec3 pos, float r) {
  if (uShowJets < 0.5) return vec3(0.0);
  float ay = abs(pos.y);
  if (ay < 1.15 || ay > 26.0) return vec3(0.0);
  float rho = length(pos.xz);
  // Parabolic collimation profile
  float jetRadius = 0.22 + 0.11 * pow(max(ay, 0.001), 0.72);
  if (rho > jetRadius * 2.5) return vec3(0.0);
  float jr = rho / jetRadius;
  float core = exp(-(jr * jr));
  float fadeIn = smoothstep(1.15, 2.5, ay);
  float fadeOut = exp(-ay * 0.11);
  float pulse = 0.72 + 0.28 * valueNoise2(vec2(ay * 0.75 - uTime * 2.2 * uSpinRate, rho * 3.0));
  vec3 jetCol = mix(vec3(0.28, 0.52, 1.0), vec3(0.78, 0.90, 1.0), core);
  return jetCol * core * fadeIn * fadeOut * pulse * 0.24;
}

vec3 traceRay(vec3 rayOrigin, vec3 rayDirection) {
  vec3 pos = rayOrigin;
  vec3 dir = normalize(rayDirection);

  // Conserved specific angular momentum squared h^2 = |x x v|^2 (constant along Schwarzschild geodesic!)
  vec3 angMom = cross(pos, dir);
  float h2 = dot(angMom, angMom);

  vec3 accumColor = vec3(0.0);
  float accumAlpha = 0.0;
  vec3 haloGlow = vec3(0.0);

  float escapeRadius = max(length(rayOrigin) + 25.0, 75.0);
  bool hitHorizon = false;

  for (int i = 0; i < MAX_STEPS; i++) {
    float r = length(pos);

    // Captured by event horizon (r = r_s = 1.0)
    if (r < 1.02) {
      hitHorizon = true;
      break;
    }

    // Escaped to infinity once moving outward past escapeRadius
    if (r > escapeRadius && dot(pos, dir) > 0.0) {
      break;
    }

    // Adaptive step size: fine near photon sphere (r ~ 1.5) and equatorial plane
    float planeFactor = clamp(abs(pos.y) / (0.55 + 0.14 * r), 0.28, 1.0);
    float dt = clamp(r * 0.08 * planeFactor, 0.04, 2.4);

    // Exact Schwarzschild null geodesic acceleration: a = -1.5 * r_s * h^2 * pos / r^5
    float invR = 1.0 / r;
    float invR2 = invR * invR;
    vec3 acc = (-1.5 * h2 * invR2 * invR2 * invR) * pos;

    // 2nd-order midpoint (RK2) integration for crisp photon ring & accurate deflection
    vec3 prevPos = pos;
    vec3 midPos = pos + dir * (0.5 * dt) + acc * (0.125 * dt * dt);
    float mr = max(length(midPos), 0.5);
    float mInvR = 1.0 / mr;
    float mInvR2 = mInvR * mInvR;
    vec3 midAcc = (-1.5 * h2 * mInvR2 * mInvR2 * mInvR) * midPos;

    pos = pos + dir * dt + midAcc * (0.5 * dt * dt);
    dir = normalize(dir + midAcc * dt);

    // Subtle volumetric photon-sphere & inner-corona halo
    float phDist = abs(r - 1.52);
    float photonRingGlow = exp(-phDist * 4.8) * 0.016 * uDiskIntensity;
    float corona = exp(-r * 0.32) * exp(-abs(pos.y) * 0.65) * 0.012 * uDiskIntensity;
    vec3 stepGlow = vec3(1.0, 0.56, 0.18) * corona + vec3(1.0, 0.78, 0.45) * photonRingGlow;
    haloGlow += stepGlow * dt * (1.0 - accumAlpha);

    // Optional relativistic jets
    if (uShowJets > 0.5) {
      haloGlow += sampleRelativisticJet(pos, r) * dt * (1.0 - accumAlpha);
    }

    // Analytic equatorial-plane crossing (handles primary, back-lensed & photon-ring disk passes)
    if ((prevPos.y > 0.0 && pos.y <= 0.0) || (prevPos.y < 0.0 && pos.y >= 0.0)) {
      float denom = prevPos.y - pos.y;
      if (abs(denom) > 1e-6) {
        float frac = clamp(prevPos.y / denom, 0.0, 1.0);
        vec3 hit = mix(prevPos, pos, frac);
        vec4 disk = sampleAccretionDisk(hit, dir);
        if (disk.a > 0.002) {
          accumColor += (1.0 - accumAlpha) * disk.rgb;
          accumAlpha += (1.0 - accumAlpha) * disk.a;
          if (accumAlpha > 0.985) break;
        }
      }
    }
  }

  if (!hitHorizon && accumAlpha < 0.985) {
    vec3 bg = backgroundSky(dir);
    accumColor += (1.0 - accumAlpha) * bg;
  }

  return accumColor + haloGlow;
}

mat3 getCameraMatrix() {
  vec3 zAxis = normalize(uCameraLookAt - uCameraPosition);
  vec3 xAxis = normalize(cross(zAxis, uCameraUp));
  vec3 yAxis = cross(xAxis, zAxis);
  return mat3(xAxis, yAxis, zAxis);
}

void main() {
  vec2 uv = (gl_FragCoord.xy / uResolution.xy) * 2.0 - 1.0;
  uv.x *= uResolution.x / uResolution.y;

  mat3 cameraMatrix = getCameraMatrix();
  float fov = 50.0 * PI / 180.0;
  vec3 rayDirection = normalize(cameraMatrix * vec3(uv, 1.0 / tan(fov * 0.5)));

  vec3 col = traceRay(uCameraPosition, rayDirection);

  // ACES Filmic tone mapping
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  col = clamp((col * (a * col + b)) / (col * (c * col + d) + e), 0.0, 1.0);
  // sRGB gamma
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));

  gl_FragColor = vec4(col, 1.0);
}
`;
}

function compileShader(
  gl: WebGLRenderingContext,
  source: string,
  type: number
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error("Shader compile error:", gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

type PresetKey = "interstellar" | "edge" | "eht" | "closeup";

const PRESETS: Record<
  PresetKey,
  { label: string; theta: number; phi: number; dist: number; mass: number }
> = {
  interstellar: { label: "Interstellar", theta: 0.35, phi: 1.32, dist: 16, mass: 1.0 },
  edge: { label: "Edge-On", theta: 0.0, phi: 1.50, dist: 15, mass: 1.0 },
  eht: { label: "EHT Face-On", theta: 0.4, phi: 0.34, dist: 17, mass: 1.2 },
  closeup: { label: "Photon Ring", theta: 0.25, phi: 1.38, dist: 8.5, mass: 1.3 },
};

const BlackHole = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);

  const [supported, setSupported] = useState(true);
  const [mass, setMass] = useState(1.0); // in units of 10 M_sun (10–40 M_sun)
  const [camDist, setCamDist] = useState(16); // physical distance in baseline r_s0 units
  const [diskIntensity, setDiskIntensity] = useState(1.15);
  const [doppler, setDoppler] = useState(true);
  const [showStars, setShowStars] = useState(true);
  const [showGrid, setShowGrid] = useState(false);
  const [showJets, setShowJets] = useState(false);
  const [autoOrbit, setAutoOrbit] = useState(true);
  const [paused, setPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [infoOpen, setInfoOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [activePreset, setActivePreset] = useState<PresetKey | null>("interstellar");

  const paramsRef = useRef({
    mass,
    camDist,
    diskIntensity,
    doppler,
    showStars,
    showGrid,
    showJets,
    autoOrbit,
    paused,
  });

  useEffect(() => {
    paramsRef.current = {
      mass,
      camDist,
      diskIntensity,
      doppler,
      showStars,
      showGrid,
      showJets,
      autoOrbit,
      paused,
    };
  }, [
    mass,
    camDist,
    diskIntensity,
    doppler,
    showStars,
    showGrid,
    showJets,
    autoOrbit,
    paused,
  ]);

  // Smooth orbital camera state with target interpolation
  const camRef = useRef({
    dragging: false,
    pointerId: -1,
    lastX: 0,
    lastY: 0,
    theta: 0.35,
    phi: 1.32,
    targetTheta: 0.35,
    targetPhi: 1.32,
    pinchDist: 0,
    activePointers: new Map<number, { x: number; y: number }>(),
  });

  const applyPreset = useCallback((key: PresetKey) => {
    const p = PRESETS[key];
    camRef.current.targetTheta = p.theta;
    camRef.current.targetPhi = p.phi;
    setCamDist(p.dist);
    setMass(p.mass);
    setActivePreset(key);
  }, []);

  const resetView = useCallback(() => {
    applyPreset("interstellar");
    setDiskIntensity(1.15);
    setDoppler(true);
    setShowStars(true);
    setShowGrid(false);
    setShowJets(false);
    setAutoOrbit(true);
    setPaused(false);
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

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = camRef.current;
    e.currentTarget.setPointerCapture(e.pointerId);
    c.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (c.activePointers.size === 1) {
      c.dragging = true;
      c.pointerId = e.pointerId;
      c.lastX = e.clientX;
      c.lastY = e.clientY;
    } else if (c.activePointers.size === 2) {
      c.dragging = false;
      const pts = Array.from(c.activePointers.values());
      c.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
    setActivePreset(null);
  }, []);

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = camRef.current;
    if (!c.activePointers.has(e.pointerId)) return;
    c.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (c.activePointers.size === 2) {
      const pts = Array.from(c.activePointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (c.pinchDist > 0) {
        const delta = (c.pinchDist - dist) * 0.06;
        setCamDist((prev) => Math.max(6, Math.min(60, +(prev + delta).toFixed(1))));
      }
      c.pinchDist = dist;
      return;
    }

    if (!c.dragging || c.pointerId !== e.pointerId) return;
    const dx = e.clientX - c.lastX;
    const dy = e.clientY - c.lastY;
    c.targetTheta += dx * 0.0055;
    c.targetPhi = Math.max(0.08, Math.min(Math.PI - 0.08, c.targetPhi - dy * 0.0055));
    c.lastX = e.clientX;
    c.lastY = e.clientY;
  }, []);

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = camRef.current;
    c.activePointers.delete(e.pointerId);
    if (c.activePointers.size < 2) c.pinchDist = 0;
    if (c.pointerId === e.pointerId) {
      c.dragging = false;
      c.pointerId = -1;
    }
  }, []);

  // Non-passive wheel listener for smooth zooming without page scroll warnings
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      setActivePreset(null);
      setCamDist((prev) => {
        const next = prev + e.deltaY * 0.018;
        return Math.max(6, Math.min(60, Math.round(next * 2) / 2));
      });
    };
    canvas.addEventListener("wheel", handleWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", handleWheel);
  }, []);

  // Initialize WebGL once (never torn down when sliders move)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl", {
      antialias: false,
      alpha: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      setSupported(false);
      return;
    }

    const isMobile =
      window.innerWidth < 768 ||
      /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
    const maxSteps = isMobile ? 105 : 155;

    const vs = compileShader(gl, VERTEX_SHADER, gl.VERTEX_SHADER);
    const fs = compileShader(gl, buildFragmentShader(maxSteps), gl.FRAGMENT_SHADER);
    if (!vs || !fs) {
      setSupported(false);
      return;
    }

    const program = gl.createProgram();
    if (!program) {
      setSupported(false);
      return;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error("Program link error:", gl.getProgramInfoLog(program));
      setSupported(false);
      return;
    }

    const uniforms = {
      uTime: gl.getUniformLocation(program, "uTime"),
      uResolution: gl.getUniformLocation(program, "uResolution"),
      uCameraPosition: gl.getUniformLocation(program, "uCameraPosition"),
      uCameraLookAt: gl.getUniformLocation(program, "uCameraLookAt"),
      uCameraUp: gl.getUniformLocation(program, "uCameraUp"),
      uDiskIntensity: gl.getUniformLocation(program, "uDiskIntensity"),
      uDopplerStrength: gl.getUniformLocation(program, "uDopplerStrength"),
      uSpinRate: gl.getUniformLocation(program, "uSpinRate"),
      uShowStars: gl.getUniformLocation(program, "uShowStars"),
      uShowGrid: gl.getUniformLocation(program, "uShowGrid"),
      uShowJets: gl.getUniformLocation(program, "uShowJets"),
    };

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    const posLoc = gl.getAttribLocation(program, "aVertexPosition");

    // Adaptive resolution scale for smooth 60fps on laptops & phones
    let renderScale = isMobile ? 0.62 : 0.85;
    const maxDpr = isMobile ? 1.35 : 1.75;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr * renderScale));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr * renderScale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    window.addEventListener("resize", resize);
    resize();

    const onContextLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(animRef.current);
    };
    canvas.addEventListener("webglcontextlost", onContextLost);

    let simTime = 0;
    let lastNow = performance.now();
    let smoothDist = paramsRef.current.camDist;
    let slowFrames = 0;
    let frameCount = 0;

    const render = (now: number) => {
      animRef.current = requestAnimationFrame(render);
      if (document.hidden) {
        lastNow = now;
        return;
      }

      const dtSec = Math.min((now - lastNow) / 1000, 0.05);
      lastNow = now;

      // Auto-adapt render scale on slower GPUs/phones during the first 60 frames
      frameCount++;
      if (frameCount > 10 && frameCount < 70) {
        if (dtSec > 0.038) {
          slowFrames++;
          if (slowFrames >= 12 && renderScale > 0.45) {
            renderScale = Math.max(0.45, renderScale - 0.12);
            slowFrames = 0;
            resize();
          }
        }
      }

      const p = paramsRef.current;
      if (!p.paused) {
        simTime += dtSec;
      }

      const c = camRef.current;
      if (p.autoOrbit && !c.dragging && !p.paused) {
        c.targetTheta += dtSec * 0.11;
      }

      // Smooth damped camera motion
      const damp = 1 - Math.exp(-8 * dtSec);
      c.theta += (c.targetTheta - c.theta) * damp;
      c.phi += (c.targetPhi - c.phi) * damp;

      // Mass visibly scales the black hole horizon relative to fixed physical camera distance
      const targetEffDist = Math.max(4.0, p.camDist / Math.pow(p.mass, 0.65));
      smoothDist += (targetEffDist - smoothDist) * damp;

      const camX = smoothDist * Math.sin(c.phi) * Math.cos(c.theta);
      const camY = smoothDist * Math.cos(c.phi);
      const camZ = smoothDist * Math.sin(c.phi) * Math.sin(c.theta);

      gl.useProgram(program);
      gl.enableVertexAttribArray(posLoc);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      gl.uniform1f(uniforms.uTime, simTime);
      gl.uniform2f(uniforms.uResolution, canvas.width, canvas.height);
      gl.uniform3f(uniforms.uCameraPosition, camX, camY, camZ);
      gl.uniform3f(uniforms.uCameraLookAt, 0, 0, 0);
      gl.uniform3f(uniforms.uCameraUp, 0, 1, 0);
      gl.uniform1f(uniforms.uDiskIntensity, p.diskIntensity);
      gl.uniform1f(uniforms.uDopplerStrength, p.doppler ? 1.0 : 0.0);
      // Heavier black holes have slower physical orbital frequency (Omega ~ 1/M)
      gl.uniform1f(uniforms.uSpinRate, 1.0 / Math.pow(p.mass, 0.45));
      gl.uniform1f(uniforms.uShowStars, p.showStars ? 1.0 : 0.0);
      gl.uniform1f(uniforms.uShowGrid, p.showGrid ? 1.0 : 0.0);
      gl.uniform1f(uniforms.uShowJets, p.showJets ? 1.0 : 0.0);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    animRef.current = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animRef.current);
      ro.disconnect();
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      gl.deleteBuffer(buf);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, []);

  // Physical telemetry for a 10 * mass solar-mass Schwarzschild black hole
  const solarMasses = mass * 10;
  const rsKm = solarMasses * 2.953;
  const iscoKm = rsKm * 3.0;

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
      className={`relative w-full overflow-hidden bg-black select-none ${
        isFullscreen ? "h-screen max-h-none" : "h-[80vh] min-h-[480px] max-h-[85vh]"
      }`}
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full block touch-none cursor-grab active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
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
        <span>Schwarzschild Metric</span>
        <span className="text-white/25">·</span>
        <span className="text-amber-300/80 tabular-nums">
          {solarMasses.toFixed(0)} M☉
        </span>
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
        <div className="absolute top-14 left-3.5 bg-black/70 border border-white/15 backdrop-blur-md rounded-2xl p-4 space-y-3 text-white/80 text-xs z-20 w-[240px] max-h-[calc(100%-5rem)] overflow-y-auto shadow-2xl">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-serif text-white tracking-wide">
              Black Hole
            </h3>
            <button
              onClick={() => setPanelOpen(false)}
              aria-label="Collapse controls"
              className="text-white/45 hover:text-white transition-colors p-0.5"
            >
              <X size={14} />
            </button>
          </div>

          {/* Camera Presets */}
          <div className="grid grid-cols-2 gap-1.5">
            {(Object.keys(PRESETS) as PresetKey[]).map((key) => (
              <button
                key={key}
                onClick={() => applyPreset(key)}
                className={`px-2 py-1 rounded-lg text-[10px] tracking-wide border transition-colors ${
                  activePreset === key
                    ? "bg-amber-400/20 border-amber-300/50 text-amber-100"
                    : "bg-white/5 border-white/10 text-white/65 hover:text-white hover:bg-white/10"
                }`}
              >
                {PRESETS[key].label}
              </button>
            ))}
          </div>

          <div className="h-px bg-white/10" />

          <label className="flex items-center justify-between gap-2">
            <span className="text-white/70">Mass</span>
            <input
              type="range"
              min="0.5"
              max="3.5"
              step="0.1"
              value={mass}
              onChange={(e) => {
                setActivePreset(null);
                setMass(parseFloat(e.target.value));
              }}
              className="w-24 accent-amber-400"
            />
            <span className="w-11 text-right tabular-nums text-[11px]">
              {solarMasses.toFixed(0)}M☉
            </span>
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="text-white/70">Distance</span>
            <input
              type="range"
              min="6"
              max="60"
              step="0.5"
              value={camDist}
              onChange={(e) => {
                setActivePreset(null);
                setCamDist(parseFloat(e.target.value));
              }}
              className="w-24 accent-amber-400"
            />
            <span className="w-11 text-right tabular-nums text-[11px]">
              {camDist.toFixed(0)} r₀
            </span>
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="text-white/70">Disk</span>
            <input
              type="range"
              min="0"
              max="2.2"
              step="0.05"
              value={diskIntensity}
              onChange={(e) => setDiskIntensity(parseFloat(e.target.value))}
              className="w-24 accent-amber-400"
            />
            <span className="w-11 text-right tabular-nums text-[11px]">
              {diskIntensity.toFixed(2)}
            </span>
          </label>

          <div className="h-px bg-white/10" />

          <div className="space-y-2">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Doppler beaming</span>
              <input
                type="checkbox"
                checked={doppler}
                onChange={(e) => setDoppler(e.target.checked)}
                className="accent-amber-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Relativistic jets</span>
              <input
                type="checkbox"
                checked={showJets}
                onChange={(e) => setShowJets(e.target.checked)}
                className="accent-amber-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Lensing grid</span>
              <input
                type="checkbox"
                checked={showGrid}
                onChange={(e) => setShowGrid(e.target.checked)}
                className="accent-amber-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Starfield</span>
              <input
                type="checkbox"
                checked={showStars}
                onChange={(e) => setShowStars(e.target.checked)}
                className="accent-amber-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-white/70">Auto-orbit</span>
              <input
                type="checkbox"
                checked={autoOrbit}
                onChange={(e) => setAutoOrbit(e.target.checked)}
                className="accent-amber-400"
              />
            </label>
          </div>

          <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2 text-[10px] space-y-1 text-white/60 tabular-nums">
            <div className="flex justify-between">
              <span>Event Horizon (r_s)</span>
              <span className="text-white/85">{rsKm.toFixed(1)} km</span>
            </div>
            <div className="flex justify-between">
              <span>Photon Sphere (1.5 r_s)</span>
              <span className="text-white/85">{(rsKm * 1.5).toFixed(1)} km</span>
            </div>
            <div className="flex justify-between">
              <span>ISCO (3.0 r_s)</span>
              <span className="text-white/85">{iscoKm.toFixed(1)} km</span>
            </div>
          </div>

          <p className="text-[10px] text-white/35">
            Drag to orbit · scroll / pinch to zoom
          </p>
        </div>
      )}

      {/* Physics Info Card */}
      {infoOpen && (
        <div className="absolute bottom-3.5 right-3.5 bg-black/70 border border-white/15 backdrop-blur-md rounded-2xl p-3.5 text-white/65 text-[11px] z-20 max-w-[270px] leading-relaxed shadow-2xl">
          <div className="flex items-start justify-between gap-2 mb-1">
            <span className="text-white/90 font-serif text-xs">
              Relativistic Ray-Tracing
            </span>
            <button
              onClick={() => setInfoOpen(false)}
              aria-label="Close info"
              className="text-white/40 hover:text-white transition-colors"
            >
              <X size={12} />
            </button>
          </div>
          Null geodesics integrate the Schwarzschild metric in real time. Light
          from the back of the accretion disk bends over and under the shadow,
          forming a bright photon ring, while relativistic Doppler beaming
          brightens and blueshifts plasma orbiting toward you.
        </div>
      )}
    </div>
  );
};

export default BlackHole;
