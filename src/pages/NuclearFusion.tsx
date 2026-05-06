import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import * as THREE from "three";

const TWO_PI = Math.PI * 2;

function createStarTexture() {
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 1700; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = Math.random() > 0.97 ? 1.8 : 0.8;
    const a = 0.25 + Math.random() * 0.75;

    ctx.fillStyle = `rgba(220,235,255,${a})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TWO_PI);
    ctx.fill();
  }

  return new THREE.CanvasTexture(canvas);
}

function createGlowTexture(colorA = "#28004d", colorB = "#ff4ccf") {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  const g = ctx.createRadialGradient(
    size / 2,
    size / 2,
    0,
    size / 2,
    size / 2,
    size / 2
  );

  g.addColorStop(0.0, colorB);
  g.addColorStop(0.35, colorA);
  g.addColorStop(1.0, "rgba(0,0,0,0)");

  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  return new THREE.CanvasTexture(canvas);
}

function createPlasmaTexture() {
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  const g = ctx.createLinearGradient(0, 0, size, size);
  g.addColorStop(0.0, "#3b00ff");
  g.addColorStop(0.25, "#853cff");
  g.addColorStop(0.55, "#ff3cc7");
  g.addColorStop(0.8, "#ff8a2a");
  g.addColorStop(1.0, "#ffe978");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 9000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const a = Math.random() * 0.08;
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  for (let i = 0; i < 24; i++) {
    const y = (i / 24) * size;
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, y + Math.sin(i) * 20);
    ctx.bezierCurveTo(
      size * 0.25,
      y + 80,
      size * 0.7,
      y - 80,
      size,
      y + Math.cos(i) * 20
    );
    ctx.stroke();
  }

  return new THREE.CanvasTexture(canvas);
}

function stellaratorPoint(
  u: number,
  v: number,
  majorRadius: number,
  minorRadius: number,
  twist: number,
  fieldPeriods: number
) {
  const modulation =
    v +
    twist * Math.sin(fieldPeriods * u) +
    0.28 * Math.sin(2.0 * fieldPeriods * u);

  const localMinor =
    minorRadius *
    (1.0 +
      0.14 * Math.cos(fieldPeriods * u + 0.7) +
      0.06 * Math.sin(2.0 * fieldPeriods * u));

  const x =
    (majorRadius + localMinor * Math.cos(modulation)) *
    Math.cos(u);

  const z =
    (majorRadius + localMinor * Math.cos(modulation)) *
    Math.sin(u);

  const y =
    localMinor *
    Math.sin(modulation) *
    (1.0 + 0.16 * Math.cos(fieldPeriods * u));

  return new THREE.Vector3(x, y, z);
}

function createPlasmaSurface(
  majorRadius: number,
  minorRadius: number,
  twist: number,
  fieldPeriods: number
) {
  const uSegments = 220;
  const vSegments = 48;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= uSegments; i++) {
    const u = (i / uSegments) * TWO_PI;

    for (let j = 0; j <= vSegments; j++) {
      const v = (j / vSegments) * TWO_PI;
      const p = stellaratorPoint(
        u,
        v,
        majorRadius,
        minorRadius,
        twist,
        fieldPeriods
      );

      positions.push(p.x, p.y, p.z);

      const center = new THREE.Vector3(
        majorRadius * Math.cos(u),
        0,
        majorRadius * Math.sin(u)
      );

      const n = p.clone().sub(center).normalize();
      normals.push(n.x, n.y, n.z);

      uvs.push(i / uSegments, j / vSegments);
    }
  }

  for (let i = 0; i < uSegments; i++) {
    for (let j = 0; j < vSegments; j++) {
      const a = i * (vSegments + 1) + j;
      const b = (i + 1) * (vSegments + 1) + j;
      const c = (i + 1) * (vSegments + 1) + j + 1;
      const d = i * (vSegments + 1) + j + 1;

      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.setAttribute(
    "normal",
    new THREE.Float32BufferAttribute(normals, 3)
  );
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();

  return geometry;
}

function createCoilCurve(
  phase: number,
  majorRadius: number,
  coilRadius: number,
  twist: number,
  fieldPeriods: number
) {
  const points: THREE.Vector3[] = [];

  for (let i = 0; i <= 360; i++) {
    const u = (i / 360) * TWO_PI;

    const v =
      phase +
      0.95 * Math.sin(fieldPeriods * u + phase) +
      0.32 * Math.sin(2.0 * fieldPeriods * u - phase);

    const p = stellaratorPoint(
      u,
      v,
      majorRadius,
      coilRadius,
      twist * 1.15,
      fieldPeriods
    );

    const outward = new THREE.Vector3(
      Math.cos(u),
      0.22 * Math.sin(fieldPeriods * u + phase),
      Math.sin(u)
    ).normalize();

    p.add(outward.multiplyScalar(0.35));
    points.push(p);
  }

  return new THREE.CatmullRomCurve3(points, true, "catmullrom", 0.35);
}

function createFieldLineCurve(
  phase: number,
  majorRadius: number,
  minorRadius: number,
  twist: number,
  fieldPeriods: number
) {
  const points: THREE.Vector3[] = [];

  for (let i = 0; i <= 620; i++) {
    const u = (i / 620) * TWO_PI * 2.0;
    const v = phase + 2.1 * u + 0.5 * Math.sin(fieldPeriods * u);

    const p = stellaratorPoint(
      u,
      v,
      majorRadius,
      minorRadius,
      twist,
      fieldPeriods
    );

    points.push(p);
  }

  return new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.45);
}

function createParticleSprite() {
  const texture = createGlowTexture("#00eaff", "#ffffff");

  return new THREE.SpriteMaterial({
    map: texture,
    color: "#8ffcff",
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

const Stellarator = () => {
  const mountRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<number>(0);

  const [supported, setSupported] = useState(true);
  const [twist, setTwist] = useState(0.95);
  const [temperature, setTemperature] = useState(1.1);
  const [showCoils, setShowCoils] = useState(true);
  const [showFieldLines, setShowFieldLines] = useState(true);
  const [showParticles, setShowParticles] = useState(true);

  const paramsRef = useRef({
    twist,
    temperature,
    showCoils,
    showFieldLines,
    showParticles,
  });

  const dragRef = useRef({
    dragging: false,
    lastX: 0,
    lastY: 0,
    theta: 0.45,
    phi: 1.05,
    distance: 8.2,
  });

  useEffect(() => {
    paramsRef.current = {
      twist,
      temperature,
      showCoils,
      showFieldLines,
      showParticles,
    };
  }, [twist, temperature, showCoils, showFieldLines, showParticles]);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    dragRef.current.dragging = true;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
  }, []);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragRef.current.dragging) return;

    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;

    dragRef.current.theta += dx * 0.006;
    dragRef.current.phi = Math.max(
      0.25,
      Math.min(Math.PI - 0.25, dragRef.current.phi - dy * 0.006)
    );

    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
  }, []);

  const onPointerUp = useCallback(() => {
    dragRef.current.dragging = false;
  }, []);

  const onWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    dragRef.current.distance = Math.max(
      4.5,
      Math.min(14.0, dragRef.current.distance + e.deltaY * 0.006)
    );
  }, []);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    let renderer: THREE.WebGLRenderer;

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
    } catch {
      setSupported(false);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#000000");

    const camera = new THREE.PerspectiveCamera(
      48,
      mount.clientWidth / mount.clientHeight,
      0.05,
      200
    );

    const root = new THREE.Group();
    scene.add(root);

    const ambient = new THREE.AmbientLight("#ffffff", 0.18);
    scene.add(ambient);

    const key = new THREE.PointLight("#b6e6ff", 3.2, 30);
    key.position.set(4.5, 4.5, 5.0);
    scene.add(key);

    const magenta = new THREE.PointLight("#ff4ce8", 2.0, 18);
    magenta.position.set(-4.5, -2.0, -4.5);
    scene.add(magenta);

    const gold = new THREE.PointLight("#ffb347", 1.6, 18);
    gold.position.set(0.0, 3.6, -5.0);
    scene.add(gold);

    const starSphere = new THREE.Mesh(
      new THREE.SphereGeometry(80, 48, 48),
      new THREE.MeshBasicMaterial({
        map: createStarTexture(),
        side: THREE.BackSide,
      })
    );
    scene.add(starSphere);

    const majorRadius = 2.25;
    const minorRadius = 0.48;
    const fieldPeriods = 5;

    const plasmaMaterial = new THREE.MeshStandardMaterial({
      map: createPlasmaTexture(),
      color: "#ffffff",
      emissive: "#b514ff",
      emissiveIntensity: 0.9,
      roughness: 0.18,
      metalness: 0.0,
      transparent: true,
      opacity: 0.73,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const plasma = new THREE.Mesh(
      createPlasmaSurface(
        majorRadius,
        minorRadius,
        paramsRef.current.twist,
        fieldPeriods
      ),
      plasmaMaterial
    );
    root.add(plasma);

    const plasmaGlow = new THREE.Mesh(
      createPlasmaSurface(
        majorRadius,
        minorRadius * 1.16,
        paramsRef.current.twist,
        fieldPeriods
      ),
      new THREE.MeshBasicMaterial({
        color: "#ff4ce8",
        transparent: true,
        opacity: 0.15,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    root.add(plasmaGlow);

    const coreGlow = new THREE.Mesh(
      new THREE.TorusGeometry(majorRadius, minorRadius * 0.55, 48, 260),
      new THREE.MeshBasicMaterial({
        color: "#6d4cff",
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    coreGlow.rotation.x = Math.PI / 2;
    root.add(coreGlow);

    const coilGroup = new THREE.Group();
    root.add(coilGroup);

    const coilMaterials = [
      new THREE.MeshStandardMaterial({
        color: "#f0c338",
        roughness: 0.25,
        metalness: 0.85,
      }),
      new THREE.MeshStandardMaterial({
        color: "#333844",
        roughness: 0.2,
        metalness: 0.9,
      }),
    ];

    const rebuildCoils = () => {
      while (coilGroup.children.length) {
        const child = coilGroup.children.pop();
        if (!child) continue;
        child.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
        });
      }

      for (let i = 0; i < 10; i++) {
        const phase = (i / 10) * TWO_PI;
        const curve = createCoilCurve(
          phase,
          majorRadius,
          minorRadius * 1.85,
          paramsRef.current.twist,
          fieldPeriods
        );

        const tube = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 220, 0.055, 12, true),
          coilMaterials[i % 2]
        );

        coilGroup.add(tube);
      }
    };

    rebuildCoils();

    const fieldGroup = new THREE.Group();
    root.add(fieldGroup);

    const fieldCurves: THREE.CatmullRomCurve3[] = [];
    const rebuildFieldLines = () => {
      while (fieldGroup.children.length) {
        const child = fieldGroup.children.pop();
        if (!child) continue;
        child.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
        });
      }

      fieldCurves.length = 0;

      for (let i = 0; i < 18; i++) {
        const phase = (i / 18) * TWO_PI;
        const curve = createFieldLineCurve(
          phase,
          majorRadius,
          minorRadius * (0.55 + 0.35 * Math.sin(i * 1.7) ** 2),
          paramsRef.current.twist,
          fieldPeriods
        );

        fieldCurves.push(curve);

        const line = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 360, 0.012, 6, false),
          new THREE.MeshBasicMaterial({
            color: i % 3 === 0 ? "#ffe88a" : i % 3 === 1 ? "#71eaff" : "#ff75e6",
            transparent: true,
            opacity: 0.55,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );

        fieldGroup.add(line);
      }
    };

    rebuildFieldLines();

    const particleGroup = new THREE.Group();
    root.add(particleGroup);

    const particleMaterial = createParticleSprite();
    const particles: {
      sprite: THREE.Sprite;
      curve: THREE.CatmullRomCurve3;
      offset: number;
      speed: number;
      scale: number;
    }[] = [];

    for (let i = 0; i < 70; i++) {
      const sprite = new THREE.Sprite(particleMaterial.clone());
      const curve = fieldCurves[i % fieldCurves.length];

      const scale = 0.045 + Math.random() * 0.065;
      sprite.scale.set(scale, scale, 1.0);
      particleGroup.add(sprite);

      particles.push({
        sprite,
        curve,
        offset: Math.random(),
        speed: 0.025 + Math.random() * 0.055,
        scale,
      });
    }

    const mechanicalRingMaterial = new THREE.MeshStandardMaterial({
      color: "#10131a",
      roughness: 0.25,
      metalness: 0.85,
    });

    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(3.55, 0.035, 12, 280),
      mechanicalRingMaterial
    );
    outerRing.rotation.x = Math.PI / 2;
    outerRing.rotation.z = 0.2;
    root.add(outerRing);

    const outerRing2 = outerRing.clone();
    outerRing2.rotation.x = Math.PI / 2;
    outerRing2.rotation.z = -0.2;
    outerRing2.scale.setScalar(1.08);
    root.add(outerRing2);

    let lastTwist = paramsRef.current.twist;
    const clock = new THREE.Clock();

    const resize = () => {
      camera.aspect = mount.clientWidth / mount.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(mount.clientWidth, mount.clientHeight);
    };

    window.addEventListener("resize", resize);
    resize();

    const render = () => {
      const t = clock.getElapsedTime();
      const params = paramsRef.current;

      if (Math.abs(params.twist - lastTwist) > 0.015) {
        plasma.geometry.dispose();
        plasma.geometry = createPlasmaSurface(
          majorRadius,
          minorRadius,
          params.twist,
          fieldPeriods
        );

        plasmaGlow.geometry.dispose();
        plasmaGlow.geometry = createPlasmaSurface(
          majorRadius,
          minorRadius * 1.16,
          params.twist,
          fieldPeriods
        );

        rebuildCoils();
        rebuildFieldLines();

        particles.forEach((p, i) => {
          p.curve = fieldCurves[i % fieldCurves.length];
        });

        lastTwist = params.twist;
      }

      const d = dragRef.current;
      camera.position.set(
        d.distance * Math.sin(d.phi) * Math.cos(d.theta),
        d.distance * Math.cos(d.phi),
        d.distance * Math.sin(d.phi) * Math.sin(d.theta)
      );
      camera.lookAt(0, 0, 0);

      root.rotation.y += 0.0015;

      const temp = params.temperature;

      plasmaMaterial.emissiveIntensity = 0.55 + temp * 0.65;
      plasmaMaterial.opacity = 0.48 + temp * 0.18;

      const glowMat = plasmaGlow.material as THREE.MeshBasicMaterial;
      glowMat.opacity = 0.08 + temp * 0.09;

      const coreMat = coreGlow.material as THREE.MeshBasicMaterial;
      coreMat.opacity = 0.11 + temp * 0.07;

      plasma.scale.setScalar(1.0 + 0.012 * Math.sin(t * 2.2));
      plasmaGlow.scale.setScalar(1.0 + 0.03 * Math.sin(t * 1.6));

      coilGroup.visible = params.showCoils;
      fieldGroup.visible = params.showFieldLines;
      particleGroup.visible = params.showParticles;

      fieldGroup.children.forEach((child, i) => {
        const mesh = child as THREE.Mesh;
        const material = mesh.material as THREE.MeshBasicMaterial;
        material.opacity =
          0.32 +
          0.28 * Math.sin(t * 1.7 + i * 0.45) ** 2;
      });

      particles.forEach((p, i) => {
        const q = (p.offset + t * p.speed) % 1;
        const pos = p.curve.getPointAt(q);
        p.sprite.position.copy(pos);
        p.sprite.scale.setScalar(
          p.scale * (0.75 + 0.35 * Math.sin(t * 8.0 + i))
        );

        const mat = p.sprite.material as THREE.SpriteMaterial;
        mat.opacity = 0.55 + 0.45 * Math.sin(t * 5.0 + i) ** 2;
      });

      renderer.render(scene, camera);
      animRef.current = requestAnimationFrame(render);
    };

    animRef.current = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animRef.current);
      window.removeEventListener("resize", resize);

      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();

        const material = mesh.material as
          | THREE.Material
          | THREE.Material[]
          | undefined;

        if (Array.isArray(material)) {
          material.forEach((m) => m.dispose());
        } else if (material) {
          material.dispose();
        }
      });

      renderer.dispose();

      if (mount.contains(renderer.domElement)) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (!supported) {
    return (
      <div className="flex items-center justify-center h-screen bg-black text-white/60">
        <div className="text-center space-y-4">
          <p className="text-xl font-serif">WebGL is not available</p>
          <p className="text-sm">
            This visualization requires a GPU-enabled browser.
          </p>
          <Link
            to="/"
            className="text-xs text-white/40 hover:text-white/70 transition-colors"
          >
            ← Back to home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative w-screen h-screen bg-black overflow-hidden"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerUp}
      onWheel={onWheel}
    >
      <div ref={mountRef} className="absolute inset-0" />

      <Link
        to="/interactive-plasma"
        className="absolute top-6 left-6 flex items-center gap-2 text-white/40 hover:text-white/80 text-xs tracking-wide uppercase transition-colors z-10"
      >
        <ArrowLeft size={14} />
        Back
      </Link>

      <div className="absolute top-6 left-1/2 -translate-x-1/2 bg-black/60 backdrop-blur-sm rounded-2xl px-4 py-2 text-white/60 text-xs tracking-wide z-10">
        Magnetic Confinement · Stellarator
      </div>

      <div className="absolute bottom-6 left-6 bg-black/70 backdrop-blur-sm rounded-2xl p-5 space-y-4 text-white/80 text-xs z-10 min-w-[250px]">
        <h3 className="text-sm font-serif text-white tracking-wide">
          Stellarator Plasma
        </h3>

        <label className="flex items-center justify-between gap-3">
          <span>Twist</span>
          <input
            type="range"
            min="0.2"
            max="1.8"
            step="0.01"
            value={twist}
            onChange={(e) => setTwist(parseFloat(e.target.value))}
            className="w-24 accent-white/60"
          />
          <span className="w-8 text-right">{twist.toFixed(1)}</span>
        </label>

        <label className="flex items-center justify-between gap-3">
          <span>Plasma</span>
          <input
            type="range"
            min="0.2"
            max="2.0"
            step="0.05"
            value={temperature}
            onChange={(e) => setTemperature(parseFloat(e.target.value))}
            className="w-24 accent-white/60"
          />
          <span className="w-8 text-right">{temperature.toFixed(1)}</span>
        </label>

        <label className="flex items-center justify-between gap-3">
          <span>Coils</span>
          <input
            type="checkbox"
            checked={showCoils}
            onChange={(e) => setShowCoils(e.target.checked)}
            className="accent-white/60"
          />
        </label>

        <label className="flex items-center justify-between gap-3">
          <span>Field lines</span>
          <input
            type="checkbox"
            checked={showFieldLines}
            onChange={(e) => setShowFieldLines(e.target.checked)}
            className="accent-white/60"
          />
        </label>

        <label className="flex items-center justify-between gap-3">
          <span>Particles</span>
          <input
            type="checkbox"
            checked={showParticles}
            onChange={(e) => setShowParticles(e.target.checked)}
            className="accent-white/60"
          />
        </label>

        <p className="text-[10px] text-white/30 pt-1">
          Drag to orbit · scroll to zoom · educational model
        </p>
      </div>

      <div className="absolute bottom-6 right-6 bg-black/60 backdrop-blur-sm rounded-2xl p-4 text-white/55 text-xs z-10 max-w-[300px] leading-relaxed">
        A stellarator uses carefully shaped external coils to twist magnetic
        field lines around a toroidal plasma, helping confine hot fusion fuel
        without relying on a large toroidal plasma current.
      </div>
    </div>
  );
};

export default Stellarator;