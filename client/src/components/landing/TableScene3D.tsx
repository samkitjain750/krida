import { useEffect, useRef } from 'react';
import {
  ACESFilmicToneMapping, AmbientLight, BoxGeometry, CanvasTexture, CircleGeometry, Clock, Color, ConeGeometry,
  CylinderGeometry, DirectionalLight, DoubleSide, Group, HemisphereLight, LatheGeometry, Mesh, MeshBasicMaterial,
  MeshPhysicalMaterial, MeshStandardMaterial, PCFSoftShadowMap, PerspectiveCamera, PMREMGenerator, PointLight,
  RepeatWrapping, Scene, SphereGeometry, SpotLight, SRGBColorSpace, TorusGeometry, Vector2, Vector3, WebGLRenderer,
  type Material,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { TableGames } from './tableTypes';

export type { TableGames };

/**
 * Landing-page game-night table: felt + wood rim under a warm lamp, with props for each
 * enabled game. The empty table paints first, then each prop builds and eases in one at a time.
 */

function prefersReducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function smoothstep(u: number) {
  const x = Math.min(1, Math.max(0, u));
  return x * x * (3 - 2 * x);
}

const BALL_COLORS = ['#ff3d7f', '#ffd23f', '#3de0ff', '#7cff6b', '#ff8a3d', '#b98cff'];
const OCHO = { R: '#E34245', Y: '#E8BF37', G: '#15915A', B: '#1679D8' };
const SHOW_FONT = '"Lilita One", "Fredoka Variable", system-ui, sans-serif';

function tex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, anisotropy = 8) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const c = cv.getContext('2d')!;
  draw(c);
  const t = new CanvasTexture(cv);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

/** Grayscale bump / roughness helper (Linear color space). */
function dataTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new CanvasTexture(cv);
  t.anisotropy = 4;
  return t;
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

function feltMaps() {
  const map = tex(512, 512, (c) => {
    const g = c.createRadialGradient(256, 230, 20, 256, 256, 280);
    g.addColorStop(0, '#3a9e6e');
    g.addColorStop(0.35, '#247a52');
    g.addColorStop(0.75, '#165c3c');
    g.addColorStop(1, '#0c3322');
    c.fillStyle = g; c.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 8000; i++) {
      const a = Math.random() * Math.PI * 2;
      const len = 1 + Math.random() * 3;
      c.strokeStyle = Math.random() > 0.5 ? `rgba(255,255,255,${0.02 + Math.random() * 0.04})` : `rgba(0,0,0,${0.03 + Math.random() * 0.06})`;
      c.lineWidth = 0.6 + Math.random();
      const x = Math.random() * 512, y = Math.random() * 512;
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); c.stroke();
    }
    const vg = c.createRadialGradient(256, 240, 40, 256, 256, 210);
    vg.addColorStop(0, 'rgba(255,230,160,0.12)');
    vg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = vg; c.fillRect(0, 0, 512, 512);
    c.strokeStyle = 'rgba(241,220,158,0.28)'; c.lineWidth = 3; c.setLineDash([10, 10]);
    c.beginPath(); c.arc(256, 256, 200, 0, Math.PI * 2); c.stroke();
    c.setLineDash([]);
    c.fillStyle = 'rgba(241,220,158,0.18)';
    c.font = `64px ${SHOW_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.shadowColor = 'rgba(0,0,0,0.35)'; c.shadowBlur = 8; c.shadowOffsetY = 3;
    c.fillText('KRIDA', 256, 256);
  });

  const bump = dataTex(256, 256, (c) => {
    c.fillStyle = '#808080'; c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4000; i++) {
      const v = 90 + Math.floor(Math.random() * 70);
      c.fillStyle = `rgb(${v},${v},${v})`;
      c.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 2, 1 + Math.random() * 2);
    }
  });
  return { map, bump };
}

function woodMaps() {
  const map = tex(512, 256, (c) => {
    const base = c.createLinearGradient(0, 0, 512, 0);
    base.addColorStop(0, '#5a2e12');
    base.addColorStop(0.25, '#7a4320');
    base.addColorStop(0.5, '#6b3818');
    base.addColorStop(0.75, '#8a4f28');
    base.addColorStop(1, '#5c3014');
    c.fillStyle = base; c.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 90; i++) {
      const x = Math.random() * 512;
      c.strokeStyle = `rgba(${40 + Math.random() * 40},${18 + Math.random() * 20},8,${0.08 + Math.random() * 0.18})`;
      c.lineWidth = 1 + Math.random() * 3;
      c.beginPath();
      c.moveTo(x, 0);
      c.bezierCurveTo(x + 8, 80, x - 10, 160, x + 4, 256);
      c.stroke();
    }
    // Subtle polish streaks
    for (let i = 0; i < 40; i++) {
      c.strokeStyle = `rgba(255,220,160,${0.02 + Math.random() * 0.05})`;
      c.lineWidth = 1;
      const y = Math.random() * 256;
      c.beginPath(); c.moveTo(0, y); c.lineTo(512, y + (Math.random() - 0.5) * 8); c.stroke();
    }
  });
  const rough = dataTex(256, 128, (c) => {
    c.fillStyle = '#666'; c.fillRect(0, 0, 256, 128);
    for (let i = 0; i < 800; i++) {
      const v = 60 + Math.floor(Math.random() * 100);
      c.fillStyle = `rgb(${v},${v},${v})`;
      c.fillRect(Math.random() * 256, Math.random() * 128, 2, 1);
    }
  });
  return { map, rough };
}

function ballTexture(n: number, color: string) {
  return tex(512, 256, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, shade(color, 1.15));
    g.addColorStop(0.5, color);
    g.addColorStop(1, shade(color, 0.75));
    c.fillStyle = g; c.fillRect(0, 0, 512, 256);
    // Specular band
    c.fillStyle = 'rgba(255,255,255,0.18)';
    c.beginPath(); c.ellipse(128, 70, 90, 28, -0.2, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.ellipse(384, 70, 90, 28, -0.2, 0, Math.PI * 2); c.fill();
    for (const cx of [128, 384]) {
      c.fillStyle = '#fff';
      c.beginPath(); c.ellipse(cx, 128, 58, 78, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#1a1a1a';
      c.font = `bold 78px ${SHOW_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(String(n), cx, 132);
    }
  });
}

function shade(hex: string, k: number) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((n >> 8) & 255) * k));
  const b = Math.min(255, Math.round((n & 255) * k));
  return `rgb(${r},${g},${b})`;
}

function roleBack() {
  return tex(512, 720, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 720);
    g.addColorStop(0, '#3a1014'); g.addColorStop(0.5, '#1a0608'); g.addColorStop(1, '#0a0204');
    c.fillStyle = g; c.fillRect(0, 0, 512, 720);
    // Fine linen
    for (let i = 0; i < 4000; i++) {
      c.fillStyle = `rgba(201,162,74,${Math.random() * 0.04})`;
      c.fillRect(Math.random() * 512, Math.random() * 720, 1, 1);
    }
    c.strokeStyle = '#d4af5a'; c.lineWidth = 10; roundRect(c, 22, 22, 468, 676, 28); c.stroke();
    c.lineWidth = 3; roundRect(c, 42, 42, 428, 636, 20); c.stroke();
    c.fillStyle = '#d4af5a';
    c.beginPath(); c.ellipse(256, 380, 120, 28, 0, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.moveTo(170, 376); c.quadraticCurveTo(178, 240, 256, 250); c.quadraticCurveTo(334, 240, 342, 376); c.fill();
    c.fillStyle = '#8a1010'; c.fillRect(176, 348, 160, 18);
    c.fillStyle = '#d4af5a'; c.font = `64px ${SHOW_FONT}`; c.textAlign = 'center'; c.fillText('?', 256, 540);
  });
}

function roleFace(label: string, color: string) {
  return tex(512, 720, (c) => {
    c.fillStyle = '#f4ead8'; c.fillRect(0, 0, 512, 720);
    for (let i = 0; i < 2000; i++) {
      c.fillStyle = `rgba(120,90,40,${Math.random() * 0.04})`;
      c.fillRect(Math.random() * 512, Math.random() * 720, 2, 2);
    }
    c.strokeStyle = color; c.lineWidth = 14; roundRect(c, 28, 28, 456, 664, 24); c.stroke();
    c.fillStyle = color; c.font = `92px ${SHOW_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.save(); c.translate(256, 360); c.rotate(-0.1); c.fillText(label, 0, 0); c.restore();
  });
}

function notepadTexture() {
  return tex(512, 640, (c) => {
    c.fillStyle = '#fbf6e8'; c.fillRect(0, 0, 512, 640);
    // Paper grain
    for (let i = 0; i < 6000; i++) {
      c.fillStyle = `rgba(80,60,20,${Math.random() * 0.05})`;
      c.fillRect(Math.random() * 512, Math.random() * 640, 1, 1);
    }
    c.strokeStyle = '#b7d0ea'; c.lineWidth = 2;
    for (let y = 130; y < 640; y += 48) { c.beginPath(); c.moveTo(0, y); c.lineTo(512, y); c.stroke(); }
    c.strokeStyle = '#e5484d'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(72, 0); c.lineTo(72, 640); c.stroke();
    c.fillStyle = '#1d2b4f'; c.font = `56px ${SHOW_FONT}`; c.textAlign = 'center';
    ['N', 'P', 'A', 'T'].forEach((l, i) => c.fillText(l, 140 + i * 90, 100));
    c.font = '36px "Fredoka Variable", system-ui, sans-serif'; c.fillStyle = '#2b4aa8';
    [['Kabir', 'Kochi', 'Koala', 'Kite'], ['Meera', 'Mumbai', 'Mole', 'Mug']].forEach((row, r) =>
      row.forEach((w, i) => c.fillText(w, 140 + i * 90, 170 + r * 48, 80)));
  });
}

function ochoFace(color: string, label: string) {
  return tex(400, 600, (c) => {
    c.fillStyle = '#f7f7f7'; roundRect(c, 0, 0, 400, 600, 36); c.fill();
    c.fillStyle = color; roundRect(c, 22, 22, 356, 556, 28); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.ellipse(200, 300, 118, 180, 0.45, 0, Math.PI * 2); c.fill();
    c.fillStyle = color; c.font = `160px ${SHOW_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(label, 200, 310);
    c.fillStyle = '#fff'; c.font = `56px ${SHOW_FONT}`; c.fillText(label, 70, 78);
    c.save(); c.translate(330, 522); c.rotate(Math.PI); c.fillText(label, 0, 0); c.restore();
  });
}

function ochoBack() {
  return tex(400, 600, (c) => {
    c.fillStyle = '#f7f7f7'; roundRect(c, 0, 0, 400, 600, 36); c.fill();
    c.fillStyle = '#0e2420'; roundRect(c, 22, 22, 356, 556, 28); c.fill();
    c.strokeStyle = '#E8BD57'; c.lineWidth = 6; roundRect(c, 48, 48, 304, 504, 20); c.stroke();
    c.fillStyle = '#E8BD57'; c.font = `110px ${SHOW_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.save(); c.translate(200, 300); c.rotate(-0.4); c.fillText('OCHO', 0, 0); c.restore();
  });
}

/** Thin card: top / bottom faces carry textures. */
function card(w: number, h: number, top: Material, bottom: Material, edge: Material, thickness = 0.022) {
  return new Mesh(new BoxGeometry(w, thickness, h), [edge, edge, top, bottom, edge, edge]);
}

function enableShadow(m: Mesh, cast = true, receive = true) {
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

export default function TableScene3D({ games, onReady }: { games: TableGames; onReady?: () => void }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    const disposables: { dispose: () => void }[] = [];
    const track = <T extends { dispose: () => void }>(x: T) => { disposables.push(x); return x; };

    const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    el.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-hidden', 'true');

    const scene = new Scene();
    const camera = new PerspectiveCamera(38, 1, 0.1, 100);
    const lookAt = new Vector3(0, -0.05, 0);

    scene.add(new HemisphereLight('#ffe8c8', '#0a1630', 0.55));
    scene.add(new AmbientLight('#ffffff', 0.18));

    const lamp = new SpotLight('#ffd89a', 90, 28, Math.PI / 5.2, 0.45, 1.35);
    lamp.position.set(0.4, 9.2, 1.2);
    lamp.target.position.set(0, 0, 0);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(1024, 1024);
    lamp.shadow.bias = -0.00015;
    lamp.shadow.normalBias = 0.03;
    lamp.shadow.radius = 2.5;
    lamp.shadow.camera.near = 2;
    lamp.shadow.camera.far = 22;
    scene.add(lamp, lamp.target);

    // IBL after the first painted frame so the table can appear sooner
    const pmrem = new PMREMGenerator(renderer);
    let envTex: ReturnType<PMREMGenerator['fromScene']>['texture'] | null = null;
    let envPending = true;
    track({ dispose: () => { envTex?.dispose(); pmrem.dispose(); } });

    const fill = new DirectionalLight('#9bb8ff', 0.35);
    fill.position.set(-7, 5, -5);
    scene.add(fill);

    const warm = new PointLight('#ffb978', 12, 14, 2);
    warm.position.set(2.2, 2.4, 1.5);
    scene.add(warm);

    // ---- table ----
    const table = new Group(); scene.add(table);
    const { map: feltMap, bump: feltBump } = feltMaps();
    // Cylinder top-cap UVs don’t match the camera on +Z — rotate so “KRIDA” reads upright.
    for (const t of [feltMap, feltBump]) {
      t.center.set(0.5, 0.5);
      t.rotation = Math.PI / 2;
    }
    track(feltMap); track(feltBump);
    const feltMat = track(new MeshStandardMaterial({
      map: feltMap, bumpMap: feltBump, bumpScale: 0.04,
      roughness: 0.92, metalness: 0.0, color: new Color('#d8d8d8'),
    }));
    const feltSide = track(new MeshStandardMaterial({ color: '#0f3d29', roughness: 0.95 }));
    const felt = enableShadow(new Mesh(track(new CylinderGeometry(4.6, 4.6, 0.28, 96)), [feltSide, feltMat, feltSide]), false, true);
    table.add(felt);

    const { map: woodMap, rough: woodRough } = woodMaps();
    track(woodMap); track(woodRough);
    woodMap.wrapS = woodMap.wrapT = RepeatWrapping;
    woodMap.repeat.set(6, 1);
    woodRough.wrapS = woodRough.wrapT = RepeatWrapping;
    woodRough.repeat.set(6, 1);

    const wood = track(new MeshStandardMaterial({
      map: woodMap, roughnessMap: woodRough, roughness: 0.42, metalness: 0.08,
      envMapIntensity: 0.7,
    }));
    const woodDark = track(new MeshStandardMaterial({
      map: woodMap, roughnessMap: woodRough, roughness: 0.55, metalness: 0.05,
      color: '#c4a07a', envMapIntensity: 0.4,
    }));

    const rimM = enableShadow(new Mesh(track(new TorusGeometry(4.65, 0.3, 28, 128)), wood));
    rimM.rotation.x = Math.PI / 2; rimM.position.y = 0.14; table.add(rimM);

    // Soft bevel lip on the inner edge
    const lip = enableShadow(new Mesh(track(new TorusGeometry(4.42, 0.06, 12, 96)), wood), true, true);
    lip.rotation.x = Math.PI / 2; lip.position.y = 0.22; table.add(lip);

    const apron = enableShadow(new Mesh(track(new CylinderGeometry(4.78, 4.15, 0.75, 96, 1, true)), woodDark), true, false);
    apron.position.y = -0.32; table.add(apron);

    const under = new Mesh(track(new CircleGeometry(4.15, 64)), track(new MeshBasicMaterial({ color: '#120a05' })));
    under.rotation.x = Math.PI / 2; under.position.y = -0.7; table.add(under);

    // Three short legs for a solid silhouette
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.4;
      const leg = enableShadow(new Mesh(track(new CylinderGeometry(0.22, 0.28, 0.55, 16)), woodDark));
      leg.position.set(Math.cos(a) * 3.2, -0.95, Math.sin(a) * 3.2);
      table.add(leg);
    }

    // Felt cylinder (h=0.28) is centred at y=0 → top face ≈ 0.14. Sit props flush on it.
    const TOP = 0.141;
    const reduced = prefersReducedMotion();

    const gold = track(new MeshPhysicalMaterial({
      color: '#e0c06a', metalness: 1, roughness: 0.28, clearcoat: 0.4, clearcoatRoughness: 0.25,
      envMapIntensity: 1.2,
    }));
    const updaters: ((t: number, dt: number) => void)[] = [];

    /** Groups that ease in after the empty table is on screen. */
    type Reveal = { g: Group; baseY: number; born: number; dur: number };
    const reveals: Reveal[] = [];
    const stageTimers: number[] = [];

    function beginReveal(g: Group, dur = 0.65) {
      table.add(g);
      if (reduced) {
        g.visible = true;
        g.scale.setScalar(1);
        return;
      }
      g.visible = true;
      g.scale.setScalar(0.001);
      reveals.push({ g, baseY: g.position.y, born: performance.now() / 1000, dur });
    }

    updaters.push(() => {
      const now = performance.now() / 1000;
      for (const r of reveals) {
        const e = smoothstep((now - r.born) / r.dur);
        r.g.scale.setScalar(0.001 + e * 0.999);
        r.g.position.y = r.baseY + (1 - e) * 0.55;
      }
    });

    // Table itself rises in gently, then props land one by one.
    if (!reduced) {
      table.scale.setScalar(0.82);
      table.position.y = -0.35;
      const tableBorn = performance.now() / 1000;
      updaters.push(() => {
        const e = smoothstep((performance.now() / 1000 - tableBorn) / 0.7);
        table.scale.setScalar(0.82 + e * 0.18);
        table.position.y = -0.35 * (1 - e);
      });
    }

    function buildBingo() {
      const wrap = new Group();
      const cageBase = new Group(); cageBase.position.set(-1.7, TOP, -1.0); cageBase.rotation.y = 0.5; wrap.add(cageBase);
      const plinth = enableShadow(new Mesh(track(new BoxGeometry(2.35, 0.16, 1.15)), wood));
      plinth.position.y = 0.08; cageBase.add(plinth);
      const plinthTop = enableShadow(new Mesh(track(new BoxGeometry(2.2, 0.04, 1.0)), wood));
      plinthTop.position.y = 0.18; cageBase.add(plinthTop);

      for (const s of [-1, 1]) {
        const post = enableShadow(new Mesh(track(new CylinderGeometry(0.045, 0.055, 1.45, 16)), gold));
        post.position.set(s * 1.02, 0.9, 0); cageBase.add(post);
        const hub = enableShadow(new Mesh(track(new SphereGeometry(0.09, 16, 12)), gold));
        hub.position.set(s * 1.02, 1.62, 0); cageBase.add(hub);
      }

      const cage = new Group(); cage.position.y = 1.62; cageBase.add(cage);
      const ringG = track(new TorusGeometry(0.78, 0.018, 10, 64));
      for (let i = 0; i < 10; i++) {
        const r = enableShadow(new Mesh(ringG, gold), true, false);
        r.rotation.x = (i / 10) * Math.PI; cage.add(r);
      }
      const equator = enableShadow(new Mesh(track(new TorusGeometry(0.78, 0.028, 10, 64)), gold), true, false);
      equator.rotation.y = Math.PI / 2; cage.add(equator);
      const axle = enableShadow(new Mesh(track(new CylinderGeometry(0.03, 0.03, 2.2, 12)), gold), true, false);
      axle.rotation.z = Math.PI / 2; cage.add(axle);

      const crank = new Group(); crank.position.set(1.12, 1.62, 0); cageBase.add(crank);
      const arm = enableShadow(new Mesh(track(new BoxGeometry(0.05, 0.52, 0.05)), gold), true, false);
      arm.position.y = 0.26; crank.add(arm);
      const knob = enableShadow(new Mesh(
        track(new SphereGeometry(0.085, 20, 16)),
        track(new MeshPhysicalMaterial({ color: '#c81e3c', roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.2 })),
      ), true, false);
      knob.position.set(0.07, 0.52, 0); crank.add(knob);

      const ballG = track(new SphereGeometry(0.15, 32, 24));
      const balls: { m: Mesh; ph: number; sp: number; r: number }[] = [];
      for (let i = 0; i < 10; i++) {
        const mat = track(new MeshPhysicalMaterial({
          map: track(ballTexture(3 + i * 7, BALL_COLORS[i % BALL_COLORS.length]!)),
          roughness: 0.22, metalness: 0.05, clearcoat: 0.55, clearcoatRoughness: 0.15,
        }));
        const m = enableShadow(new Mesh(ballG, mat));
        cageBase.add(m);
        balls.push({ m, ph: Math.random() * Math.PI * 2, sp: 1.15 + Math.random() * 1.25, r: 0.28 + Math.random() * 0.28 });
      }
      [[-0.15, 0.45, 7], [0.45, 0.95, 22], [-0.75, 1.25, 41], [0.15, 1.55, 58]].forEach(([x, z, n], i) => {
        const m = enableShadow(new Mesh(ballG, track(new MeshPhysicalMaterial({
          map: track(ballTexture(n!, BALL_COLORS[(i + 2) % 6]!)),
          roughness: 0.22, clearcoat: 0.55, clearcoatRoughness: 0.15,
        }))));
        m.position.set(x!, TOP + 0.15, z!); m.rotation.set(0.35, i * 0.7, 0.25); wrap.add(m);
      });

      updaters.push((t) => {
        cage.rotation.x = t * 1.55; crank.rotation.x = t * 1.55;
        for (const b of balls) {
          const a = t * b.sp + b.ph;
          const lift = Math.max(0, Math.sin(a)) ** 2;
          b.m.position.set(Math.sin(a * 0.7 + b.ph) * 0.38, 1.62 - 0.52 + lift * 1.05 * b.r, Math.cos(a) * b.r * 0.72);
          b.m.rotation.set(a * 2.2, a, a * 0.4);
        }
      });
      beginReveal(wrap);
    }

    function buildMafia() {
      const backMat = track(new MeshStandardMaterial({ map: track(roleBack()), roughness: 0.55, metalness: 0.05 }));
      const edge = track(new MeshStandardMaterial({ color: '#1a0507', roughness: 0.7 }));
      const faces = [['MAFIA', '#b31717'], ['DOCTOR', '#127a5a'], ['DETECTIVE', '#1f4fa8'], ['VILLAGER', '#6b4a12']] as const;
      const TH = 0.014;
      const group = new Group(); group.position.set(1.9, TOP, 0.9); group.rotation.y = -0.35;
      const cards: Mesh[] = [];
      for (let i = 0; i < 5; i++) {
        const [label, col] = faces[i % faces.length]!;
        const faceMat = track(new MeshStandardMaterial({ map: track(roleFace(label, col)), roughness: 0.65 }));
        // No cast shadow — thin cards + soft lamp shadows read as floating.
        const m = enableShadow(card(0.82, 1.18, backMat, faceMat, edge, TH), false, true);
        group.add(m); cards.push(m);
      }

      // Stay face-down on the felt: fan slowly breathes, then one card slides toward you and back.
      updaters.push((t) => {
        const breath = 0.5 + 0.5 * Math.sin(t * 0.7);
        const spread = 0.38 + breath * 0.08;
        const fanZ = 0.08 + breath * 0.05;
        const twist = 0.14 + breath * 0.04;

        // Offer pulse every ~7s: slide the centre card forward, pause, return.
        const cyc = (t % 7) / 7;
        let offer = 0;
        if (cyc > 0.55 && cyc < 0.7) offer = smoothstep((cyc - 0.55) / 0.15);
        else if (cyc >= 0.7 && cyc < 0.82) offer = 1;
        else if (cyc >= 0.82 && cyc < 0.95) offer = 1 - smoothstep((cyc - 0.82) / 0.13);

        cards.forEach((m, i) => {
          const mid = i === 2;
          m.position.set(
            (i - 2) * spread,
            TH / 2 + i * TH * 0.85,
            Math.abs(i - 2) * fanZ - (mid ? offer * 0.55 : 0),
          );
          m.rotation.set(0, (i - 2) * -twist, 0);
        });
      });
      beginReveal(group);
    }

    function buildNpat() {
      const g = new Group(); g.position.set(-1.6, TOP, 1.7); g.rotation.y = 0.35;
      const paper = track(new MeshStandardMaterial({ color: '#f3ecd8', roughness: 0.88 }));
      const pad = enableShadow(card(1.28, 1.58, track(new MeshStandardMaterial({ map: track(notepadTexture()), roughness: 0.88 })), paper, paper, 0.04));
      pad.scale.y = 2.2; pad.position.y = 0.045; g.add(pad);

      const pencil = new Group(); pencil.position.set(0.98, 0.08, 0.12); pencil.rotation.set(Math.PI / 2, 0, 0.5); g.add(pencil);
      const body = enableShadow(new Mesh(
        track(new CylinderGeometry(0.055, 0.055, 1.28, 8)),
        track(new MeshStandardMaterial({ color: '#f0b000', roughness: 0.45, metalness: 0.05 })),
      ), true, false);
      pencil.add(body);
      const ferrule = enableShadow(new Mesh(
        track(new CylinderGeometry(0.058, 0.058, 0.1, 12)),
        track(new MeshPhysicalMaterial({ color: '#c0c6cc', metalness: 0.9, roughness: 0.35 })),
      ), true, false);
      ferrule.position.y = -0.58; pencil.add(ferrule);
      const tip = enableShadow(new Mesh(track(new ConeGeometry(0.055, 0.16, 8)), track(new MeshStandardMaterial({ color: '#e8c9a0', roughness: 0.7 }))), true, false);
      tip.position.y = 0.72; pencil.add(tip);
      const graphite = enableShadow(new Mesh(track(new ConeGeometry(0.018, 0.06, 8)), track(new MeshStandardMaterial({ color: '#2a2a2a', roughness: 0.5 }))), true, false);
      graphite.position.y = 0.82; pencil.add(graphite);
      const rub = enableShadow(new Mesh(track(new CylinderGeometry(0.058, 0.058, 0.12, 16)), track(new MeshStandardMaterial({ color: '#e8909c', roughness: 0.85 }))), true, false);
      rub.position.y = -0.68; pencil.add(rub);

      const timer = new Group(); timer.position.set(-0.98, 0.02, -0.55); g.add(timer);
      const glassPts = [
        new Vector2(0.26, 0), new Vector2(0.26, 0.06), new Vector2(0.22, 0.18),
        new Vector2(0.06, 0.38), new Vector2(0.045, 0.42), new Vector2(0.06, 0.46),
        new Vector2(0.22, 0.66), new Vector2(0.26, 0.78), new Vector2(0.26, 0.84),
      ];
      const glass = enableShadow(new Mesh(
        track(new LatheGeometry(glassPts, 32)),
        track(new MeshPhysicalMaterial({
          color: '#dceef8', transparent: true, opacity: 0.32, roughness: 0.08,
          transmission: 0.4, thickness: 0.12, ior: 1.45, metalness: 0, side: DoubleSide,
        })),
      ), true, false);
      glass.position.y = 0.02; timer.add(glass);

      const sand = track(new MeshStandardMaterial({ color: '#e0a84a', roughness: 0.85 }));
      const sandTop = enableShadow(new Mesh(track(new ConeGeometry(0.16, 0.28, 20)), sand), false, false);
      sandTop.rotation.x = Math.PI; timer.add(sandTop);
      const sandBot = enableShadow(new Mesh(track(new ConeGeometry(0.16, 0.28, 20)), sand), false, false);
      timer.add(sandBot);
      for (const s of [-1, 1] as const) {
        const cap = enableShadow(new Mesh(track(new CylinderGeometry(0.3, 0.3, 0.055, 24)), wood), true, true);
        cap.position.y = s > 0 ? 0.88 : 0; timer.add(cap);
      }

      updaters.push((t) => {
        const k = (t % 8) / 8;
        sandTop.scale.setScalar(Math.max(0.08, 1 - k)); sandTop.position.y = 0.58 + (1 - k) * 0.02;
        sandBot.scale.setScalar(Math.max(0.08, k)); sandBot.position.y = 0.08 + k * 0.12;
        pencil.rotation.z = 0.5 + Math.sin(t * 1.3) * 0.05;
      });
      beginReveal(g);
    }

    function buildOcho() {
      const TH = 0.014;
      const g = new Group(); g.position.set(1.4, TOP, -1.6); g.rotation.y = -0.2;
      const edge = track(new MeshStandardMaterial({ color: '#f0f0f0', roughness: 0.5 }));
      const back = track(new MeshStandardMaterial({ map: track(ochoBack()), roughness: 0.5 }));
      for (let i = 0; i < 8; i++) {
        const m = enableShadow(card(0.72, 1.08, back, back, edge, TH), false, true);
        m.position.set(-0.9, TH / 2 + i * TH * 0.9, 0);
        m.rotation.y = (i % 2 ? 0.035 : -0.028);
        g.add(m);
      }
      const hand = new Group(); hand.position.set(0.45, 0, 0.1); g.add(hand);
      (['R', 'Y', 'G', 'B'] as const).forEach((k, i) => {
        const face = track(new MeshStandardMaterial({ map: track(ochoFace(OCHO[k], i === 3 ? '8' : String(2 + i * 2))), roughness: 0.5 }));
        const m = enableShadow(card(0.72, 1.08, face, back, edge, TH), false, true);
        m.position.set((i - 1.5) * 0.34, TH / 2 + i * TH * 0.9, 0);
        m.rotation.y = (i - 1.5) * -0.22;
        hand.add(m);
      });
      // Slight lateral shuffle — stay on the felt (no bounce)
      updaters.push((t) => {
        hand.position.x = Math.sin(t * 0.7) * 0.03;
        hand.rotation.y = Math.sin(t * 0.55) * 0.04;
      });
      beginReveal(g);
    }

    const stages: Array<() => void> = [];
    if (games.bingo) stages.push(buildBingo);
    if (games.mafia) stages.push(buildMafia);
    if (games.npat) stages.push(buildNpat);
    if (games.ocho) stages.push(buildOcho);

    // ---- camera: gentle sway + pointer tilt (no scroll zoom) ----
    let px = 0, py = 0, tx = 0, ty = 0;
    const onPointer = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
      ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
    };
    window.addEventListener('pointermove', onPointer, { passive: true });

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = w / h < 1.1 ? 46 : 36;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();

    let visible = true;
    const io = new IntersectionObserver(([e]) => { visible = !!e?.isIntersecting; if (visible) loop(); }, { threshold: 0.01 });
    io.observe(el);

    const clock = new Clock();
    let raf = 0, t = 0, first = true;
    function loop() {
      cancelAnimationFrame(raf);
      if (disposed || !visible || document.hidden) return;
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, clock.getDelta()); t += dt;
      px += (tx - px) * 0.05; py += (ty - py) * 0.05;
      const sway = Math.sin(t * 0.25) * 0.35;
      const ang = sway + px * 0.45;
      const radius = 10.8;
      const height = 6.4 + py * 0.9;
      camera.position.set(Math.sin(ang) * radius, height, Math.cos(ang) * radius);
      camera.lookAt(lookAt);
      for (const u of updaters) u(t, dt);
      renderer.render(scene, camera);
      if (first) {
        first = false;
        onReady?.();
        // Empty table is visible — land each game prop in sequence.
        if (reduced) {
          for (const s of stages) s();
        } else {
          stages.forEach((s, i) => {
            stageTimers.push(window.setTimeout(() => { if (!disposed) s(); }, 450 + i * 380));
          });
        }
      } else if (envPending) {
        envPending = false;
        const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
        envTex = env.texture;
        scene.environment = env.texture;
        scene.environmentIntensity = 0.55;
      }
    }
    const onVis = () => { if (!document.hidden) { clock.getDelta(); loop(); } };
    document.addEventListener('visibilitychange', onVis);
    loop();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      for (const id of stageTimers) window.clearTimeout(id);
      io.disconnect(); ro.disconnect();
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('visibilitychange', onVis);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [games.bingo, games.mafia, games.npat, games.ocho]);

  return <div ref={host} className="absolute inset-0" />;
}
