// 3D表示（第3段階）。上面図の配置（部品の位置・大きさ）をそのまま立体にする。Three.js は 3D タブを開いたときだけ読み込む。
// 座標：X＝右、Y＝上、Z＝後ろ向き（後車軸が Z=0）。上面図の 1 px はホイールベースから決めた縮尺で m に直す。
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { AppState } from "./state";
import { cgInfo, ports } from "./layoutcalc";
import { layoutFor, type Box, type Pt } from "./topview";

type P2 = [number, number];
const mirrorX = (pts: P2[]): P2[] => pts.map(([x, y]) => [340 - x, y]);

// ---- カートのフレーム（上面図と同じ座標、px） ----
const KART_TUBES: { pts: P2[]; r: number }[] = (() => {
  const rail: P2[] = [[128, 45], [112, 95], [104, 170], [106, 300], [116, 345]];
  const nerf: P2[] = [[104, 146], [62, 146], [50, 160], [50, 276], [62, 290], [106, 290]];
  const t = (pts: P2[], r = 0.015) => ({ pts, r });
  return [
    t(rail), t(mirrorX(rail)),
    t([[112, 95], [228, 95]]), t([[104, 170], [236, 170]]), t([[116, 345], [224, 345]]),
    t([[100, 56], [135, 38], [170, 32], [205, 38], [240, 56]], 0.0125), t([[128, 45], [170, 37], [212, 45]], 0.011),
    t(nerf, 0.0125), t(mirrorX(nerf), 0.0125),
    t([[50, 370], [62, 384], [278, 384], [290, 370]], 0.0125), t([[116, 345], [116, 384]], 0.011), t([[224, 345], [224, 384]], 0.011),
    t([[76, 95], [112, 95]], 0.012), t([[264, 95], [228, 95]], 0.012),
  ];
})();

const MONOCOQUE: P2[] = [[160, 34], [170, 28], [180, 34], [196, 110], [214, 190], [214, 300], [126, 300], [126, 190], [144, 110]];
const POD: P2[] = [[126, 170], [96, 178], [82, 196], [82, 284], [96, 299], [126, 300]];

export class View3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
  private controls: OrbitControls;
  private car = new THREE.Group();
  private ground: THREE.Mesh;
  private running = true;
  private body: string | null = null;
  private mats = new Map<string, THREE.Material>();

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.append(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 0.8;
    this.controls.maxDistance = 12;

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(2.5, 5, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = sc.bottom = -3;
    sc.right = sc.top = 3;
    this.scene.add(sun);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0xd9dde1, roughness: 1 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground, this.car);

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    const loop = () => {
      if (!this.running) return;
      if (this.container.offsetParent !== null) {
        this.controls.update();
        this.renderer.render(this.scene, this.camera);
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private resize(): void {
    const w = this.container.clientWidth || 300;
    const h = this.container.clientHeight || 360;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose(): void {
    this.running = false;
    this.renderer.dispose();
  }

  private mat(key: string, make: () => THREE.Material): THREE.Material {
    let m = this.mats.get(key);
    if (!m) {
      m = make();
      this.mats.set(key, m);
    }
    return m;
  }
  private std(color: number, rough = 0.6, metal = 0.1): THREE.Material {
    return this.mat(`s${color}-${rough}-${metal}`, () => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal }));
  }

  /** 構成と配置から車を作り直す */
  update(st: AppState, dark: boolean): void {
    this.scene.background = new THREE.Color(dark ? 0x202326 : 0xeef1f4);
    (this.ground.material as THREE.MeshStandardMaterial).color.set(dark ? 0x2c3035 : 0xd9dde1);
    for (const c of [...this.car.children]) {
      this.car.remove(c);
      c.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }

    const L = layoutFor(st.bodyStyle);
    const cg = cgInfo(st);
    const s = cg.mmPerPx / 1000; // px → m
    const X = (x: number) => (x - 170) * s;
    const Z = (y: number) => (y - L.axleY) * s;
    const V = (x: number, y: number, h: number) => new THREE.Vector3(X(x), h, Z(y));
    const tireR = st.vehicle.tireDiameter_mm / 2000;
    const kart = st.bodyStyle === "kart";
    const add = (m: THREE.Object3D) => {
      m.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      this.car.add(m);
      return m;
    };
    const rod = (a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material) => {
      const len = a.distanceTo(b);
      const g = new THREE.CylinderGeometry(r, r, len, 12);
      const m = new THREE.Mesh(g, mat);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      return add(m);
    };
    const box = (x: number, y: number, z: number, w: number, h: number, d: number, mat: THREE.Material | THREE.Material[]) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      return add(m);
    };
    /** 上面図の多角形を高さ方向に押し出す */
    const extrude = (pts: P2[], base: number, height: number, mat: THREE.Material, hole?: { cx: number; cy: number; rx: number; ry: number }) => {
      const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
      if (hole) {
        const hp = new THREE.Path();
        hp.absellipse(hole.cx, hole.cy, hole.rx, hole.ry, 0, Math.PI * 2, true, 0);
        shape.holes.push(hp);
      }
      const g = new THREE.ExtrudeGeometry(shape, { depth: height / s, bevelEnabled: false });
      g.rotateX(Math.PI / 2);
      g.translate(-170, (base + height) / s, -L.axleY);
      g.scale(s, s, s);
      return add(new THREE.Mesh(g, mat));
    };
    const wheel = (x: number, y: number, width: number) => {
      const g = new THREE.Group();
      const tyre = new THREE.Mesh(new THREE.CylinderGeometry(tireR, tireR, width, 32), this.std(0x1b1d20, 0.9));
      tyre.rotation.z = Math.PI / 2;
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(tireR * 0.62, tireR * 0.62, width * 1.02, 24), this.std(kart ? 0x2a2d31 : 0xb8bec4, 0.4, 0.6));
      rim.rotation.z = Math.PI / 2;
      g.add(tyre, rim);
      g.position.set(X(x), tireR, Z(y));
      return add(g);
    };

    // ---- 車体 ----
    const steel = this.std(0xaab1b8, 0.35, 0.8);
    if (kart) {
      wheel(62, L.frontAxleY, 0.13);
      wheel(278, L.frontAxleY, 0.13);
      wheel(40, L.axleY, 0.21);
      wheel(300, L.axleY, 0.21);
      for (const t of KART_TUBES) for (let i = 1; i < t.pts.length; i++) rod(V(t.pts[i - 1][0], t.pts[i - 1][1], 0.07), V(t.pts[i][0], t.pts[i][1], 0.07), t.r, steel);
      box(X(170), 0.045, Z(179), 76 * s, 0.006, 246 * s, this.std(0x2b2f33, 0.8)); // フロアトレイ
      extrude([[112, 48], [140, 36], [170, 32], [200, 36], [228, 48], [220, 62], [170, 50], [120, 62]], 0.07, 0.1, this.std(0x2e5fa8, 0.4)); // ノーズ
      rod(V(20, L.axleY, tireR), V(320, L.axleY, tireR), 0.02, steel); // 後車軸 Ø40
      // シートとドライバ
      box(X(170), 0.12, Z(250), 60 * s, 0.12, 100 * s, this.std(0x1f2328, 0.7));
      const back = box(X(170), 0.36, Z(296), 60 * s, 0.42, 0.04, this.std(0x1f2328, 0.7));
      back.rotation.x = -0.35;
      this.driver(V(170, 252, 0.2), V(170, 180, 0.52), V(170, 76, 0.12), 0.85, add);
      rod(V(170, 112, 0.15), V(170, 180, 0.5), 0.012, this.std(0x2a2d31));
    } else {
      wheel(70, L.frontAxleY, 0.2);
      wheel(270, L.frontAxleY, 0.2);
      wheel(56, L.axleY, 0.25);
      wheel(284, L.axleY, 0.25);
      const carbon = this.std(0x2a2d31, 0.35, 0.2);
      const blue = this.std(0x2d63c4, 0.35, 0.1);
      // 中の部品が見えるよう、モノコックとサイドポッドは半透明にする
      const glass = (color: number, opacity: number) =>
        this.mat(`g${color}-${opacity}`, () => new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.1, transparent: true, opacity, depthWrite: false }));
      extrude(MONOCOQUE, 0.1, 0.36, glass(0x2a2d31, 0.55), { cx: 170, cy: 168, rx: 25, ry: 40 });
      extrude(POD, 0.08, 0.28, glass(0x2d63c4, 0.5));
      extrude(mirrorX(POD), 0.08, 0.28, glass(0x2d63c4, 0.5));
      box(X(170), 0.07, Z(26), 240 * s, 0.03, 16 * s, carbon); // フロントウイング
      for (const x of [48, 292]) box(X(x), 0.12, Z(28), 0.02, 0.14, 34 * s, blue);
      box(X(170), 0.9, Z(413), 156 * s, 0.03, 18 * s, carbon); // リヤウイング
      for (const x of [89, 250]) box(X(x), 0.82, Z(410), 0.02, 0.26, 34 * s, blue);
      rod(V(150, 386, 0.3), V(150, 410, 0.88), 0.012, carbon);
      rod(V(190, 386, 0.3), V(190, 410, 0.88), 0.012, carbon);
      const rear: P2[] = [[130, 300], [140, 386], [200, 386], [210, 300]];
      for (let i = 1; i < rear.length; i++) rod(V(rear[i - 1][0], rear[i - 1][1], 0.22), V(rear[i][0], rear[i][1], 0.22), 0.012, steel);
      // サスペンション
      const arm = this.std(0x3c4146, 0.5, 0.5);
      for (const side of [1, -1]) {
        const sx = (x: number) => (side > 0 ? x : 340 - x);
        rod(V(sx(144), 92, 0.18), V(sx(93), L.frontAxleY, tireR), 0.008, arm);
        rod(V(sx(148), 116, 0.3), V(sx(93), L.frontAxleY, tireR + 0.04), 0.008, arm);
        rod(V(sx(128), 330, 0.2), V(sx(86), L.axleY, tireR), 0.008, arm);
        rod(V(sx(134), 374, 0.28), V(sx(86), L.axleY, tireR + 0.04), 0.008, arm);
      }
      box(X(170), tireR, Z(355), 32 * s, 0.14, 24 * s, this.std(0x6b7178, 0.4, 0.6)); // デフ
      rod(V(86, 355, tireR), V(154, 355, tireR), 0.016, steel);
      rod(V(186, 355, tireR), V(254, 355, tireR), 0.016, steel);
      // ロールフープとドライバ
      rod(V(140, 214, 0.46), V(150, 214, 0.95), 0.014, steel);
      rod(V(200, 214, 0.46), V(190, 214, 0.95), 0.014, steel);
      rod(V(150, 214, 0.95), V(190, 214, 0.95), 0.014, steel);
      this.driver(V(170, 190, 0.22), V(170, 141, 0.5), V(170, 70, 0.2), 0.78, add);
    }

    // ---- 部品 ----
    const base = kart ? 0.05 : 0.14;
    const p = ports(st, cg.boxes);
    const hOf = (b: Box, mass: number, density: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, mass / density / (b.w * s * b.h * s)));
    const c = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
    // 電池
    const bb = cg.boxes.battery;
    const bh = hOf(bb, st.battery.mass_kg, 2200, 0.06, 0.38);
    const cyl = /P42A|21700|18650|Li-ion/i.test(st.battery.name);
    const lead = /鉛/.test(st.battery.name);
    const caseM = this.std(0x2b3036, 0.6);
    const topM = this.std(lead ? 0x141414 : cyl ? 0x17868d : 0x3577cf, 0.45, 0.1);
    box(X(c(bb).x), base + bh / 2, Z(c(bb).y), bb.w * s, bh, bb.h * s, [caseM, caseM, topM, caseM, caseM, caseM]);
    const term = (pt: Pt, color: number) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.03, 12), this.std(color, 0.4));
      m.position.set(X(pt.x), base + bh + 0.015, Z(pt.y));
      add(m);
    };
    term(p.bt.pos, 0xd63031);
    term(p.bt.neg, 0x2d3436);
    // インバータ
    const ib = cg.boxes.inverter;
    const ih = kart ? 0.08 : 0.1;
    const alu = this.std(0xc9ced3, 0.35, 0.7);
    box(X(c(ib).x), base + ih / 2, Z(c(ib).y), ib.w * s, ih, ib.h * s, alu);
    const along = ib.w >= ib.h;
    const nFin = Math.max(4, Math.floor((along ? ib.w : ib.h) / 5));
    for (let i = 0; i < nFin; i++) {
      const f = (i + 0.5) / nFin;
      if (along) box(X(ib.x + ib.w * f), base + ih + 0.008, Z(c(ib).y), 0.004, 0.016, ib.h * s * 0.9, alu);
      else box(X(c(ib).x), base + ih + 0.008, Z(ib.y + ib.h * f), ib.w * s * 0.9, 0.016, 0.004, alu);
    }
    // モータ（軸は車軸と平行）
    const mb = cg.boxes.motor;
    const mr = (mb.h * s) / 2;
    const mLen = (mb.w - 12) * s;
    const mY = Math.max(mr + base - 0.02, kart ? tireR : mr + 0.12);
    const mColor = st.motor.type === "IM" ? 0x34507a : /emrax/i.test(st.motor.id) || st.motor.type === "PMSM" ? 0xb8bec4 : 0x3b4046;
    const mot = new THREE.Mesh(new THREE.CylinderGeometry(mr, mr, mLen, 32), this.std(mColor, 0.4, 0.5));
    mot.rotation.z = Math.PI / 2;
    mot.position.set(X(mb.x + (mb.w - 12) / 2), mY, Z(c(mb).y));
    add(mot);
    if (/emrax/i.test(st.motor.id)) {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(mr * 1.01, mr * 1.01, mLen * 0.24, 32), this.std(0x1f5fbf, 0.4, 0.3));
      ring.rotation.z = Math.PI / 2;
      ring.position.copy(mot.position);
      add(ring);
    }
    const spX = mb.x + mb.w - 4;
    rod(new THREE.Vector3(X(mb.x + mb.w - 12), mY, Z(c(mb).y)), new THREE.Vector3(X(spX + 2), mY, Z(c(mb).y)), Math.max(0.008, mr * 0.16), steel);
    const sprocket = (x: number, y: number, z: number, r: number) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.008, 28), this.std(0x4a4f55, 0.5, 0.6));
      m.rotation.z = Math.PI / 2;
      m.position.set(x, y, z);
      return add(m);
    };
    const rSmall = Math.min(0.045, mr * 0.55);
    const rBig = kart ? 0.1 : 0.09;
    const axX = kart ? X(Math.min(310, Math.max(30, spX))) : X(196);
    sprocket(X(spX), mY, Z(c(mb).y), rSmall);
    sprocket(axX, tireR, 0, rBig);
    const chainM = this.std(0x2b2b2b, 0.6, 0.5);
    rod(new THREE.Vector3(X(spX), mY + rSmall, Z(c(mb).y)), new THREE.Vector3(axX, tireR + rBig, 0), 0.005, chainM);
    rod(new THREE.Vector3(X(spX), mY - rSmall, Z(c(mb).y)), new THREE.Vector3(axX, tireR - rBig, 0), 0.005, chainM);

    // ---- 高電圧ケーブル ----
    const cable = (a: THREE.Vector3, b: THREE.Vector3, mm2: number) => {
      const lift = 0.05 + a.distanceTo(b) * 0.15;
      const curve = new THREE.CatmullRomCurve3([a, a.clone().setY(a.y + lift * 0.6), a.clone().lerp(b, 0.5).setY(Math.max(a.y, b.y) + lift), b.clone().setY(b.y + lift * 0.6), b]);
      const r = (Math.sqrt(mm2 / Math.PI) + 1.6) / 1000;
      add(new THREE.Mesh(new THREE.TubeGeometry(curve, 40, r, 10, false), this.std(0xf28c28, 0.5)));
    };
    const top = base + bh + 0.03;
    const invMid = base + ih * 0.5;
    cable(new THREE.Vector3(X(p.bt.pos.x), top, Z(p.bt.pos.y)), new THREE.Vector3(X(p.ip.pos.x), invMid, Z(p.ip.pos.y)), st.wiring.dc_mm2);
    cable(new THREE.Vector3(X(p.bt.neg.x), top, Z(p.bt.neg.y)), new THREE.Vector3(X(p.ip.neg.x), invMid, Z(p.ip.neg.y)), st.wiring.dc_mm2);
    p.ip.ac.forEach((a, i) => cable(new THREE.Vector3(X(a.x), base + ih * 0.4, Z(a.y)), new THREE.Vector3(X(p.mp.ac[i].x), mY + mr, Z(p.mp.ac[i].y)), st.wiring.ac_mm2));

    // ---- 重心 ----
    const h = st.vehicle.cgHeight_m ?? 0.25;
    const ball = new THREE.Group();
    const half = (color: number, rot: number) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.035, 24, 12, 0, Math.PI), this.std(color, 0.4));
      m.rotation.y = rot;
      return m;
    };
    ball.add(half(0xffffff, 0), half(0x111111, Math.PI));
    ball.position.set(X(cg.pt.x), h, Z(cg.pt.y));
    this.car.add(ball);
    const lineG = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(X(cg.pt.x), 0, Z(cg.pt.y)), ball.position.clone()]);
    const line = new THREE.Line(lineG, new THREE.LineDashedMaterial({ color: dark ? 0xefefef : 0x191919, dashSize: 0.02, gapSize: 0.015 }));
    line.computeLineDistances();
    this.car.add(line);

    // カメラは構成が変わったときだけ合わせ直す（回した向きは保つ）
    if (this.body !== st.bodyStyle) {
      this.body = st.bodyStyle;
      const wb = (L.axleY - L.frontAxleY) * s;
      // 右斜め前・少し上から
      this.controls.target.set(0, 0.2, -wb / 2);
      this.camera.position.set(wb * 2.0, wb * 1.6, -wb * 2.7);
      this.controls.update();
    }
  }

  /** ドライバ（胴・腕・脚・ヘルメット） */
  private driver(hip: THREE.Vector3, wheel: THREE.Vector3, feet: THREE.Vector3, helmetY: number, add: (o: THREE.Object3D) => THREE.Object3D): void {
    const suit = this.std(0x2e5fa8, 0.7);
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.28, 6, 12), suit);
    torso.position.copy(hip).add(new THREE.Vector3(0, 0.25, 0.03));
    torso.rotation.x = -0.35;
    add(torso);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 16), this.std(0xf4f4f4, 0.25, 0.1));
    helmet.position.set(hip.x, helmetY, hip.z - 0.02);
    add(helmet);
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.131, 0.018, 8, 32, Math.PI), this.std(0xd7263d, 0.4));
    stripe.position.copy(helmet.position);
    stripe.rotation.y = Math.PI / 2;
    add(stripe);
    const limb = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
      const len = a.distanceTo(b);
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.01, len - 2 * r), 4, 8), suit);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      add(m);
    };
    for (const sx of [-0.17, 0.17]) {
      limb(new THREE.Vector3(hip.x + sx, hip.y + 0.42, hip.z), new THREE.Vector3(wheel.x + sx * 0.75, wheel.y, wheel.z + 0.04), 0.045);
      limb(new THREE.Vector3(hip.x + sx * 0.6, hip.y + 0.02, hip.z - 0.05), new THREE.Vector3(feet.x + sx * 0.5, feet.y, feet.z), 0.06);
    }
    const sw = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.015, 8, 32), this.std(0x1d1f22, 0.6));
    sw.position.copy(wheel);
    sw.rotation.x = Math.PI / 2 - 0.6;
    add(sw);
  }
}
