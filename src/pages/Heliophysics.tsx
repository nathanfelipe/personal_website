import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Info } from "lucide-react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

function createEarthTexture() {
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  const ocean = ctx.createLinearGradient(0, 0, size, size);
  ocean.addColorStop(0, "#0b2b6f");
  ocean.addColorStop(0.5, "#123f91");
  ocean.addColorStop(1, "#061a45");
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = "#2f7d4a";
  for (let i = 0; i < 22; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 35 + Math.random() * 90;

    ctx.beginPath();
    for (let a = 0; a < Math.PI * 2; a += 0.4) {
      const rr = r * (0.65 + Math.random() * 0.55);
      const px = x + Math.cos(a) * rr;
      const py = y + Math.sin(a) * rr * 0.55;
      if (a === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = "rgba(255,255,255,0.45)";
  for (let i = 0; i < 55; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const w = 60 + Math.random() * 160;
    const h = 12 + Math.random() * 38;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, Math.random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  return new THREE.CanvasTexture(canvas);
}

function createSunTexture() {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  // Fill entire canvas so the sphere has full coverage (no transparent/dark wedge)
  ctx.fillStyle = "#ff7a00";
  ctx.fillRect(0, 0, size, size);

  // Procedural granulation across the whole texture
  for (let i = 0; i < 9000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 60 + Math.floor(Math.random() * 80);
    const g = 80 + Math.floor(Math.random() * 140);
    const alpha = 0.15 + Math.random() * 0.35;
    ctx.fillStyle = `rgba(255,${g + 60},${r > 120 ? 60 : 0},${alpha})`;
    ctx.fillRect(x, y, 2 + Math.random() * 2, 2 + Math.random() * 2);
  }

  // Bright highlights
  for (let i = 0; i < 1500; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    ctx.fillStyle = `rgba(255,240,180,${0.2 + Math.random() * 0.4})`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  return new THREE.CanvasTexture(canvas);
}

function createIntensityTexture() {
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  const image = ctx.createImageData(size, size);
  const data = image.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x / size - 0.5) * 2.0;
      const ny = (y / size - 0.5) * 2.0;

      const r = Math.sqrt(nx * nx + ny * ny);
      const tail = Math.max(0, nx);
      const daysideCompression = Math.exp(-((nx + 0.05) ** 2) / 0.42 - (ny ** 2) / 0.26);
      const ring = Math.exp(-((r - 0.42) ** 2) / 0.018);
      const tailSheet = Math.exp(-(ny * ny) / 0.035) * Math.exp(-Math.max(-nx, 0) * 3.0) * tail;

      let v = 0.18 + 0.65 * daysideCompression + 0.45 * ring + 0.35 * tailSheet;
      v = Math.max(0, Math.min(1, v));

      let R = 0;
      let G = 0;
      let B = 0;

      if (v < 0.35) {
        const t = v / 0.35;
        R = 185 + t * 65;
        G = 25 + t * 60;
        B = 140 - t * 60;
      } else if (v < 0.7) {
        const t = (v - 0.35) / 0.35;
        R = 250;
        G = 85 + t * 135;
        B = 80 - t * 45;
      } else {
        const t = (v - 0.7) / 0.3;
        R = 250;
        G = 220 + t * 25;
        B = 35 + t * 135;
      }

      const i = (y * size + x) * 4;
      data[i] = R;
      data[i + 1] = G;
      data[i + 2] = B;
      data[i + 3] = 210;
    }
  }

  ctx.putImageData(image, 0, 0);
  return new THREE.CanvasTexture(canvas);
}

function createDipoleLine(radius: number, longitude: number, color = "#ffd36e") {
  const points: THREE.Vector3[] = [];

  const phi = longitude;
  const r0 = radius;

  for (let t = -1.15; t <= 1.15; t += 0.035) {
    const lat = t;
    const r = r0 * Math.cos(lat) ** 2;

    const x = r * Math.cos(lat) * Math.cos(phi);
    const z = r * Math.cos(lat) * Math.sin(phi);
    const y = r * Math.sin(lat);

    points.push(new THREE.Vector3(x, y, z));
  }

  const curve = new THREE.CatmullRomCurve3(points);
  const geometry = new THREE.TubeGeometry(curve, 96, 0.018, 8, false);
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.78,
  });

  const tube = new THREE.Mesh(geometry, material);

  const arrowPoint = points[Math.floor(points.length * 0.68)];
  const nextPoint = points[Math.floor(points.length * 0.72)];
  const direction = nextPoint.clone().sub(arrowPoint).normalize();

  const cone = new THREE.Mesh(
    new THREE.ConeGeometry(0.08, 0.22, 16),
    new THREE.MeshBasicMaterial({ color })
  );

  cone.position.copy(arrowPoint);
  cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);

  const group = new THREE.Group();
  group.add(tube);
  group.add(cone);
  return group;
}

const Magnetosphere = () => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [showPlane, setShowPlane] = useState(true);
  const [showFieldLines, setShowFieldLines] = useState(true);
  const [planeOpacity, setPlaneOpacity] = useState(0.82);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#02021f");

    const camera = new THREE.PerspectiveCamera(
      45,
      mount.clientWidth / mount.clientHeight,
      0.1,
      200
    );
    camera.position.set(0, 6, 12);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
    });

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    mount.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance = 4;
    controls.maxDistance = 28;
    controls.target.set(0, 0, 0);

    scene.add(new THREE.AmbientLight("#ffffff", 0.38));

    const sunLight = new THREE.DirectionalLight("#fff3c7", 3.5);
    sunLight.position.set(-14, 5, -8);
    scene.add(sunLight);

    const rimLight = new THREE.PointLight("#5aa9ff", 1.2, 20);
    rimLight.position.set(5, 4, 6);
    scene.add(rimLight);

    const stars = new THREE.Group();
    for (let i = 0; i < 900; i++) {
      const star = new THREE.Mesh(
        new THREE.SphereGeometry(0.01 + Math.random() * 0.018, 6, 6),
        new THREE.MeshBasicMaterial({
          color: Math.random() > 0.8 ? "#ffe6b0" : "#d8e8ff",
          transparent: true,
          opacity: 0.55 + Math.random() * 0.45,
        })
      );

      const r = 55 + Math.random() * 80;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);

      star.position.set(
        r * Math.sin(phi) * Math.cos(theta),
        r * Math.cos(phi),
        r * Math.sin(phi) * Math.sin(theta)
      );

      stars.add(star);
    }
    scene.add(stars);

    const planeTexture = createIntensityTexture();
    const planeMaterial = new THREE.MeshBasicMaterial({
      map: planeTexture,
      transparent: true,
      opacity: planeOpacity,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // Sun position (defined later but we need direction now for plane alignment)
    const sunPos = new THREE.Vector3(-9.5, 4.2, -6.2);
    // Angle around Y axis so the texture's +x (anti-sun / magnetotail) points
    // opposite to the sun's projection on the XZ plane.
    const sunAngle = Math.atan2(-sunPos.z, -sunPos.x); // sun direction angle
    const antiSunAngle = sunAngle + Math.PI;

    const planeGroup = new THREE.Group();
    planeGroup.rotation.y = antiSunAngle;
    scene.add(planeGroup);

    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14, 80, 80),
      planeMaterial
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = -0.04;
    planeGroup.add(plane);

    const grid = new THREE.GridHelper(14, 14, "#ffffff", "#ffffff");
    grid.material.transparent = true;
    grid.material.opacity = 0.12;
    grid.position.y = -0.035;
    planeGroup.add(grid);

    const earth = new THREE.Mesh(
      new THREE.SphereGeometry(1, 96, 96),
      new THREE.MeshStandardMaterial({
        map: createEarthTexture(),
        roughness: 0.8,
        metalness: 0.0,
      })
    );
    earth.rotation.y = -0.4;
    scene.add(earth);

    const atmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(1.045, 96, 96),
      new THREE.MeshBasicMaterial({
        color: "#66b7ff",
        transparent: true,
        opacity: 0.16,
        side: THREE.BackSide,
      })
    );
    scene.add(atmosphere);

    const auroraNorth = new THREE.Mesh(
      new THREE.TorusGeometry(0.36, 0.025, 12, 80),
      new THREE.MeshBasicMaterial({
        color: "#d43cff",
        transparent: true,
        opacity: 0.7,
      })
    );
    auroraNorth.position.y = 0.74;
    auroraNorth.rotation.x = Math.PI / 2;
    scene.add(auroraNorth);

    const auroraSouth = auroraNorth.clone();
    auroraSouth.position.y = -0.74;
    scene.add(auroraSouth);

    const sun = new THREE.Mesh(
      new THREE.SphereGeometry(0.62, 64, 64),
      new THREE.MeshBasicMaterial({
        map: createSunTexture(),
      })
    );
    sun.position.set(-9.5, 4.2, -6.2);
    scene.add(sun);

    // Soft circular glow around the sun (radial-gradient sprite so it doesn't
    // render as a square cutting through the sphere)
    const glowCanvas = document.createElement("canvas");
    glowCanvas.width = 256;
    glowCanvas.height = 256;
    const gctx = glowCanvas.getContext("2d")!;
    const ggrad = gctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    ggrad.addColorStop(0, "rgba(255,180,60,0.55)");
    ggrad.addColorStop(0.4, "rgba(255,120,20,0.25)");
    ggrad.addColorStop(1, "rgba(255,80,0,0)");
    gctx.fillStyle = ggrad;
    gctx.fillRect(0, 0, 256, 256);

    const sunGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: new THREE.CanvasTexture(glowCanvas),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    sunGlow.scale.set(2.4, 2.4, 1);
    sunGlow.position.copy(sun.position);
    scene.add(sunGlow);

    const fieldGroup = new THREE.Group();

    [2.0, 2.6, 3.25, 4.0].forEach((r, i) => {
      fieldGroup.add(createDipoleLine(r, 0, i % 2 ? "#ffe9a3" : "#ffd36e"));
      fieldGroup.add(createDipoleLine(r, Math.PI, i % 2 ? "#ffe9a3" : "#ffd36e"));
    });

    fieldGroup.add(createDipoleLine(4.6, Math.PI * 0.08, "#ffe6a0"));
    fieldGroup.add(createDipoleLine(4.6, Math.PI * 1.08, "#ffe6a0"));

    scene.add(fieldGroup);

    const axisGroup = new THREE.Group();

    const axisMaterialX = new THREE.LineBasicMaterial({ color: "#ff2c2c" });
    const axisMaterialY = new THREE.LineBasicMaterial({ color: "#00ff4c" });
    const axisMaterialZ = new THREE.LineBasicMaterial({ color: "#1e45ff" });

    const makeAxis = (
      end: THREE.Vector3,
      material: THREE.LineBasicMaterial,
      label: string,
      labelColor: string
    ) => {
      const geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        end,
      ]);
      const line = new THREE.Line(geometry, material);

      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.08, 0.24, 16),
        new THREE.MeshBasicMaterial({ color: labelColor })
      );
      cone.position.copy(end);
      cone.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        end.clone().normalize()
      );

      const spriteCanvas = document.createElement("canvas");
      spriteCanvas.width = 128;
      spriteCanvas.height = 128;
      const ctx = spriteCanvas.getContext("2d")!;
      ctx.fillStyle = labelColor;
      ctx.font = "bold 48px sans-serif";
      ctx.fillText(label, 42, 74);

      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: new THREE.CanvasTexture(spriteCanvas),
          transparent: true,
        })
      );
      sprite.position.copy(end.clone().multiplyScalar(1.12));
      sprite.scale.set(0.45, 0.45, 1);

      const group = new THREE.Group();
      group.add(line);
      group.add(cone);
      group.add(sprite);
      return group;
    };

    axisGroup.add(makeAxis(new THREE.Vector3(2.2, 0, 0), axisMaterialX, "X", "#ff2c2c"));
    axisGroup.add(makeAxis(new THREE.Vector3(0, 0, 2.2), axisMaterialY, "Y", "#00ff4c"));
    axisGroup.add(makeAxis(new THREE.Vector3(0, 2.6, 0), axisMaterialZ, "Z", "#1e45ff"));
    scene.add(axisGroup);

    const clock = new THREE.Clock();

    const animate = () => {
      const t = clock.getElapsedTime();

      earth.rotation.y += 0.0018;
      atmosphere.rotation.y += 0.0018;

      sun.rotation.y += 0.003;

      auroraNorth.scale.setScalar(1 + 0.04 * Math.sin(t * 2.3));
      auroraSouth.scale.setScalar(1 + 0.04 * Math.cos(t * 2.1));

      fieldGroup.children.forEach((child, i) => {
        child.visible = showFieldLines;
        child.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          const mat = mesh.material as THREE.MeshBasicMaterial | undefined;
          if (mat && "opacity" in mat) {
            mat.opacity = 0.65 + 0.2 * Math.sin(t * 1.5 + i);
          }
        });
      });

      plane.visible = showPlane;
      grid.visible = showPlane;
      planeMaterial.opacity = planeOpacity;

      controls.update();
      renderer.render(scene, camera);
      requestAnimationFrame(animate);
    };

    animate();

    const onResize = () => {
      if (!mount) return;
      camera.aspect = mount.clientWidth / mount.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(mount.clientWidth, mount.clientHeight);
    };

    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("resize", onResize);
      renderer.dispose();
      mount.removeChild(renderer.domElement);
    };
  }, [showPlane, showFieldLines, planeOpacity]);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#02021f]">
      <div ref={mountRef} className="absolute inset-0" />

      <Link
        to="/interactive-plasma"
        className="absolute top-6 left-6 flex items-center gap-2 text-white/50 hover:text-white text-xs tracking-wide uppercase transition-colors z-10"
      >
        <ArrowLeft size={14} />
        Back
      </Link>

      <div className="absolute top-6 left-1/2 -translate-x-1/2 bg-[#0b102e]/80 border border-white/10 backdrop-blur-md rounded-2xl px-4 py-2 text-white/80 text-xs z-10">
        GSM Coordinates · Educational Magnetosphere
      </div>

      <div className="absolute bottom-6 left-6 bg-[#0b102e]/80 border border-white/10 backdrop-blur-md rounded-2xl p-5 space-y-4 text-white/80 text-xs z-10 min-w-[250px]">
        <h3 className="text-sm font-serif text-white tracking-wide">
          Earth Magnetosphere
        </h3>

        <label className="flex items-center justify-between gap-3">
          <span>Intensity plane</span>
          <input
            type="checkbox"
            checked={showPlane}
            onChange={(e) => setShowPlane(e.target.checked)}
            className="accent-white/70"
          />
        </label>

        <label className="flex items-center justify-between gap-3">
          <span>Field lines</span>
          <input
            type="checkbox"
            checked={showFieldLines}
            onChange={(e) => setShowFieldLines(e.target.checked)}
            className="accent-white/70"
          />
        </label>

        <label className="flex items-center justify-between gap-3">
          <span>Plane opacity</span>
          <input
            type="range"
            min="0.2"
            max="1"
            step="0.01"
            value={planeOpacity}
            onChange={(e) => setPlaneOpacity(parseFloat(e.target.value))}
            className="w-28 accent-white/70"
          />
        </label>

        <p className="text-[10px] text-white/35 pt-1">
          Drag to orbit · scroll to zoom · illustrative, not real data
        </p>
      </div>

      <div className="absolute bottom-6 right-6 bg-[#0b102e]/80 border border-white/10 backdrop-blur-md rounded-2xl p-4 text-white/70 text-xs z-10 max-w-[280px]">
        <div className="flex items-start gap-2">
          <Info size={14} className="mt-0.5 shrink-0" />
          <p>
            The colored plane is a synthetic magnetic-field intensity map.
            Yellow indicates stronger field magnitude near Earth; magenta
            indicates weaker regions farther away.
          </p>
        </div>
      </div>
    </div>
  );
};

export default Magnetosphere;