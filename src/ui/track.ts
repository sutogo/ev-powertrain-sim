// 走行アニメーション（Canvas 2D、横から見た直線コース）。シミュレーション結果の x(t) をなぞるだけで、物理は持たない。
import type { BodyStyle } from "../data/catalog";
import type { SimSample } from "../sim/types";

export interface Ghost {
  t: number[];
  x: number[];
}

/** 背景の色。ダークモードでは夜のコースにする（車の色はそのまま） */
const DAY = {
  sky0: "#cfe6fb", sky1: "#f4f8fc", hills: "#c4d6e4", fence: "#9aa7b1", road: "#5d6469", road2: "#4c5257",
  trunk: "#8a7560", leafA: "#7fae86", leafB: "#6c9f78", post: "#2b3238", ghost: "#191919", ghostText: "rgba(25,25,25,0.6)",
  barBg: "rgba(255,255,255,0.85)", barTrack: "#c2c2c2", barFill: "#257de0", barDone: "#008a17", stars: false,
};
const NIGHT: typeof DAY = {
  sky0: "#08111f", sky1: "#22324a", hills: "#1a2638", fence: "#55616d", road: "#3a4045", road2: "#2e3338",
  trunk: "#43392f", leafA: "#35603f", leafB: "#2b5035", post: "#808b95", ghost: "#efefef", ghostText: "rgba(239,239,239,0.7)",
  barBg: "rgba(25,25,25,0.8)", barTrack: "#474747", barFill: "#338ced", barDone: "#0aac23", stars: true,
};

export class TrackView {
  private pal = DAY;

  /** ダークモードなら夜のコースで描く */
  setDark(dark: boolean): void {
    this.pal = dark ? NIGHT : DAY;
    if (this.last) this.draw(this.last.s, this.last.finished, this.last.finishTime);
  }

  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private distance = 50;
  private body: BodyStyle = "kart";
  private tireR = 0.14;
  private ghost: Ghost | null = null;
  /** 比較用の構成（色つき・半透明で走る） */
  private rival: Ghost | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  private resize(): void {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.last) this.draw(this.last.s, this.last.finished, this.last.finishTime);
  }

  setRun(distance: number, body: BodyStyle, tireDiameter_mm: number): void {
    this.distance = distance;
    this.body = body;
    this.tireR = tireDiameter_mm / 2000;
  }

  setGhost(g: Ghost | null): void {
    this.ghost = g;
  }

  setRival(g: Ghost | null): void {
    this.rival = g;
  }

  private last: { s: SimSample; finished: boolean; finishTime: number | null } | null = null;

  /** 画面に映す幅 [m] */
  private get viewMeters(): number {
    // 画面幅に応じて、車がおよそ 150〜230 px に見えるようにする
    const carPx = Math.min(230, Math.max(150, this.w * 0.2));
    return (this.carLength() * this.w) / carPx;
  }

  draw(s: SimSample, finished: boolean, finishTime: number | null): void {
    this.last = { s, finished, finishTime };
    const { ctx, w, h } = this;
    if (w === 0) return;
    const ppm = w / this.viewMeters; // px per m
    const groundY = h * 0.78;
    // カメラ：車を左から 35% の位置に置く
    const camX = Math.max(-3, s.x - this.viewMeters * 0.35);
    const sx = (x: number) => (x - camX) * ppm;

    // 空
    const sky = ctx.createLinearGradient(0, 0, 0, groundY);
    sky.addColorStop(0, this.pal.sky0);
    sky.addColorStop(1, this.pal.sky1);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, groundY);
    if (this.pal.stars) {
      // 星（ほとんど動かない遠景）
      ctx.fillStyle = "rgba(255,255,255,0.75)";
      for (let i = 0; i < 70; i++) {
        const a = ((Math.sin(i * 91.7) * 43758.5453) % 1 + 1) % 1;
        const b = ((Math.sin(i * 17.3) * 12345.678) % 1 + 1) % 1;
        const px = ((a * w * 1.5 - camX * 0.02 * ppm) % w + w) % w;
        ctx.fillRect(px, b * groundY * 0.7, a > 0.85 ? 1.6 : 1, a > 0.85 ? 1.6 : 1);
      }
    }

    // 遠景の山（視差 0.1）
    this.hills(camX * 0.1 * ppm, groundY - h * 0.12, h * 0.16, this.pal.hills, 0.004);
    // 中景の木（視差 0.45）
    this.trees(camX, ppm, 0.45, groundY - 6);

    // スタンドのフェンス（視差 0.8）
    ctx.fillStyle = this.pal.fence;
    const fenceOff = camX * 0.8;
    for (let m = Math.floor(fenceOff / 2) * 2; m < fenceOff + this.viewMeters / 0.8 + 4; m += 2) {
      const px = (m - fenceOff) * ppm * 0.8;
      ctx.fillRect(px, groundY - 26, 2, 22);
    }
    ctx.fillRect(0, groundY - 26, w, 2);
    ctx.fillRect(0, groundY - 14, w, 1.5);

    // 路面
    ctx.fillStyle = this.pal.road;
    ctx.fillRect(0, groundY, w, h - groundY);
    ctx.fillStyle = this.pal.road2;
    ctx.fillRect(0, groundY + (h - groundY) * 0.55, w, (h - groundY) * 0.45);
    // 縁石（1 m ごとの紅白。速度感と距離の目安）
    for (let m = Math.floor(camX); m < camX + this.viewMeters + 1; m++) {
      ctx.fillStyle = ((m % 2) + 2) % 2 === 0 ? "#e04848" : "#f4f4f4";
      ctx.fillRect(sx(m), groundY, ppm + 0.5, 5);
    }

    // スタートライン・ゴールライン
    this.checkerLine(sx(0), groundY, h - groundY, false);
    this.checkerLine(sx(this.distance), groundY, h - groundY, true);

    // 距離の看板（10 m ごと、近距離は 5 m ごと）
    const every = this.distance <= 60 ? 5 : 10;
    ctx.font = '600 11px system-ui, "Segoe UI", sans-serif';
    ctx.textAlign = "center";
    for (let m = 0; m <= this.distance; m += every) {
      const px = sx(m);
      if (px < -40 || px > w + 40) continue;
      ctx.fillStyle = this.pal.post;
      ctx.fillRect(px - 1, groundY - 44, 2, 18);
      ctx.fillStyle = m === this.distance ? "#191919" : "#ffffff";
      ctx.strokeStyle = "#2b3238";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(px - 18, groundY - 60, 36, 17, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = m === this.distance ? "#ffffff" : "#191919";
      ctx.fillText(`${m} m`, px, groundY - 47.5);
    }

    // 実測のゴースト
    if (this.rival) {
      const rx = interp(this.rival.t, this.rival.x, s.t);
      ctx.save();
      ctx.globalAlpha = 0.45;
      this.car(sx(rx), groundY, ppm, rx, null);
      ctx.restore();
      ctx.fillStyle = this.pal.ghostText;
      ctx.font = '600 11px system-ui, "Segoe UI", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText("比較", sx(rx), groundY - this.carLength() * ppm * 0.5);
    }
    if (this.ghost) {
      const gx = interp(this.ghost.t, this.ghost.x, s.t);
      ctx.save();
      ctx.globalAlpha = 0.35;
      this.car(sx(gx), groundY, ppm, gx, this.pal.ghost);
      ctx.restore();
      ctx.fillStyle = this.pal.ghostText;
      ctx.font = '11px system-ui, "Segoe UI", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText("実測", sx(gx), groundY - this.carLength() * ppm * 0.5);
    }

    // スピード線
    const v = s.v;
    if (v > 3) {
      ctx.strokeStyle = "rgba(255,255,255,0.6)";
      ctx.lineWidth = 1.5;
      const n = Math.min(6, Math.floor(v / 4));
      for (let i = 0; i < n; i++) {
        const y = groundY - 8 - i * (this.carLength() * ppm * 0.07);
        const len = Math.min(120, v * 2.5) * (0.6 + 0.4 * Math.sin(i * 1.7 + s.t * 9));
        ctx.beginPath();
        ctx.moveTo(sx(s.x) - 6, y);
        ctx.lineTo(sx(s.x) - 6 - len, y);
        ctx.stroke();
      }
    }

    // 車
    this.car(sx(s.x), groundY, ppm, s.x, null);

    // 上部の進捗バー
    this.progress(s.x, finished);

    if (finished && finishTime != null) {
      ctx.fillStyle = "rgba(25,25,25,0.92)";
      ctx.beginPath();
      ctx.roundRect(w / 2 - 110, h * 0.2, 220, 44, 8);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = '700 20px system-ui, "Segoe UI", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(`FINISH  ${finishTime.toFixed(2)} s`, w / 2, h * 0.2 + 29);
    }
  }

  private carLength(): number {
    return this.body === "kart" ? 1.8 : 2.9;
  }

  private hills(offsetPx: number, baseY: number, amp: number, color: string, freq: number): void {
    const { ctx, w } = this;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, baseY + amp);
    for (let x = 0; x <= w; x += 8) {
      const u = (x + offsetPx) * freq;
      const y = baseY + amp * 0.5 - amp * 0.5 * (Math.sin(u) * 0.6 + Math.sin(u * 2.3 + 1) * 0.3 + Math.sin(u * 5.1) * 0.1);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, baseY + amp + 40);
    ctx.lineTo(0, baseY + amp + 40);
    ctx.fill();
  }

  private trees(camX: number, ppm: number, parallax: number, baseY: number): void {
    const { ctx } = this;
    const off = camX * parallax;
    const spacing = 7;
    const start = Math.floor(off / spacing) - 1;
    const end = start + Math.ceil(this.viewMeters / parallax / spacing) + 3;
    for (let i = start; i <= end; i++) {
      const jitter = ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
      const m = i * spacing + jitter * 3;
      const px = (m - off) * ppm * parallax;
      const size = (18 + jitter * 16) * (this.h / 260);
      ctx.fillStyle = this.pal.trunk;
      ctx.fillRect(px - 2, baseY - size * 0.5, 4, size * 0.5);
      ctx.fillStyle = jitter > 0.5 ? this.pal.leafA : this.pal.leafB;
      ctx.beginPath();
      ctx.arc(px, baseY - size * 0.75, size * 0.42, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private checkerLine(px: number, y: number, height: number, finish: boolean): void {
    const { ctx } = this;
    if (px < -20 || px > this.w + 20) return;
    if (!finish) {
      ctx.fillStyle = "#f4f4f4";
      ctx.fillRect(px - 2, y, 4, height);
      return;
    }
    const sq = 5;
    for (let row = 0; row * sq < height; row++) {
      for (let col = 0; col < 2; col++) {
        ctx.fillStyle = (row + col) % 2 === 0 ? "#111" : "#f4f4f4";
        ctx.fillRect(px - sq + col * sq, y + row * sq, sq, sq);
      }
    }
    // ゴールゲート
    ctx.fillStyle = this.pal.post;
    ctx.fillRect(px - 1.5, y - this.h * 0.55, 3, this.h * 0.55);
  }

  /** 車を描く。px は車の後端ではなく「前輪と後輪の中間」、x は車輪の回転角用 */
  private car(px: number, groundY: number, ppm: number, x: number, mono: string | null): void {
    const { ctx } = this;
    const L = this.carLength() * ppm;
    const r = Math.max(this.tireR * ppm, 5);
    const angle = x / this.tireR;
    const col = (c: string) => mono ?? c;
    ctx.save();
    ctx.translate(px, groundY);

    if (this.body === "kart") {
      const wb = L * 0.58;
      const rr = r;
      const fr = r * 0.85;
      // フレーム
      ctx.fillStyle = col("#3a3f44");
      ctx.fillRect(-wb / 2 - rr * 0.6, -rr * 0.9, wb + rr * 1.4, rr * 0.22);
      // サイドポンツーン
      ctx.fillStyle = col("#1f6fd1");
      ctx.beginPath();
      ctx.roundRect(-wb * 0.25, -rr * 1.15, wb * 0.55, rr * 0.4, 3);
      ctx.fill();
      // フロントカウル
      ctx.beginPath();
      ctx.moveTo(wb / 2 + fr * 1.1, -rr * 0.7);
      ctx.lineTo(wb / 2 + fr * 0.2, -rr * 1.35);
      ctx.lineTo(wb / 2 - fr * 0.6, -rr * 1.35);
      ctx.lineTo(wb / 2 - fr * 0.6, -rr * 0.7);
      ctx.closePath();
      ctx.fill();
      // シート
      ctx.fillStyle = col("#222");
      ctx.beginPath();
      ctx.roundRect(-wb * 0.42, -rr * 2.0, rr * 0.5, rr * 1.2, 3);
      ctx.fill();
      // モータとバッテリ（後方の箱）
      ctx.fillStyle = col("#8a949c");
      ctx.fillRect(-wb / 2 - rr * 0.5, -rr * 1.5, rr * 0.9, rr * 0.55);
      ctx.fillStyle = col("#f2a600");
      ctx.fillRect(-wb * 0.1, -rr * 1.35, rr * 0.9, rr * 0.25);
      // ドライバ
      this.driver(-wb * 0.2, -rr * 1.2, rr * 1.25, col);
      // ステアリング
      ctx.strokeStyle = col("#222");
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(wb * 0.2, -rr * 1.0);
      ctx.lineTo(wb * 0.08, -rr * 2.0);
      ctx.stroke();
      this.wheel(-wb / 2, -rr, rr, angle, col);
      this.wheel(wb / 2, -fr, fr, angle * (rr / fr), col);
    } else {
      const wb = L * 0.62;
      const rr = r;
      // 車体（ノーズからリアまで）
      ctx.fillStyle = col("#1f6fd1");
      ctx.beginPath();
      ctx.moveTo(L * 0.62, -rr * 0.45); // ノーズ先端
      ctx.lineTo(L * 0.3, -rr * 0.95);
      ctx.lineTo(L * 0.05, -rr * 1.25);
      ctx.lineTo(-L * 0.25, -rr * 1.35);
      ctx.lineTo(-L * 0.42, -rr * 1.0);
      ctx.lineTo(-L * 0.45, -rr * 0.35);
      ctx.lineTo(L * 0.3, -rr * 0.35);
      ctx.closePath();
      ctx.fill();
      // サイドポッド
      ctx.fillStyle = col("#185aab");
      ctx.beginPath();
      ctx.roundRect(-L * 0.22, -rr * 1.0, L * 0.3, rr * 0.55, 4);
      ctx.fill();
      // ドライバ
      this.driver(-L * 0.02, -rr * 1.1, rr * 0.9, col, true);
      // フロントウイング
      ctx.fillStyle = col("#222");
      ctx.fillRect(L * 0.48, -rr * 0.28, L * 0.2, rr * 0.12);
      // リアウイング
      ctx.fillRect(-L * 0.42, -rr * 2.2, 3, rr * 1.0);
      ctx.beginPath();
      ctx.roundRect(-L * 0.52, -rr * 2.35, L * 0.2, rr * 0.3, 2);
      ctx.fill();
      this.wheel(-wb / 2, -rr, rr, angle, col);
      this.wheel(wb / 2, -rr * 0.95, rr * 0.95, angle * 1.05, col);
    }
    ctx.restore();
  }

  private driver(x: number, y: number, size: number, col: (c: string) => string, lowered = false): void {
    const { ctx } = this;
    // 胴体
    ctx.fillStyle = col("#e04848");
    ctx.beginPath();
    ctx.roundRect(x - size * 0.22, y - size * (lowered ? 0.5 : 0.9), size * 0.45, size * (lowered ? 0.6 : 0.95), 4);
    ctx.fill();
    // ヘルメット
    ctx.fillStyle = col("#f4f4f4");
    ctx.beginPath();
    ctx.arc(x + size * 0.02, y - size * (lowered ? 0.72 : 1.12), size * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = col("#222");
    ctx.beginPath();
    ctx.roundRect(x + size * 0.06, y - size * (lowered ? 0.8 : 1.2), size * 0.22, size * 0.12, 2);
    ctx.fill();
  }

  private wheel(cx: number, cy: number, r: number, angle: number, col: (c: string) => string): void {
    const { ctx } = this;
    ctx.fillStyle = col("#1b1b1b");
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = col("#9aa3aa");
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = col("#3a3f44");
    ctx.lineWidth = Math.max(1.5, r * 0.12);
    for (let k = 0; k < 5; k++) {
      const a = angle + (k * 2 * Math.PI) / 5;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * r * 0.55, cy + Math.sin(a) * r * 0.55);
      ctx.stroke();
    }
  }

  private progress(x: number, finished: boolean): void {
    const { ctx, w } = this;
    const pad = 16;
    const y = 14;
    ctx.fillStyle = this.pal.barBg;
    ctx.beginPath();
    ctx.roundRect(pad - 6, y - 8, w - pad * 2 + 12, 16, 8);
    ctx.fill();
    ctx.fillStyle = this.pal.barTrack;
    ctx.fillRect(pad, y - 1, w - pad * 2, 2);
    const f = Math.min(1, x / this.distance);
    ctx.fillStyle = finished ? this.pal.barDone : this.pal.barFill;
    ctx.fillRect(pad, y - 2, (w - pad * 2) * f, 4);
    ctx.beginPath();
    ctx.arc(pad + (w - pad * 2) * f, y, 5, 0, Math.PI * 2);
    ctx.fill();
    if (this.rival) {
      ctx.fillStyle = this.pal.ghostText;
      const rx = interp(this.rival.t, this.rival.x, this.last?.s.t ?? 0);
      ctx.beginPath();
      ctx.arc(pad + (w - pad * 2) * Math.min(1, rx / this.distance), y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    if (this.ghost) {
      ctx.fillStyle = this.pal.ghostText;
      const gx = interp(this.ghost.t, this.ghost.x, this.last?.s.t ?? 0);
      ctx.beginPath();
      ctx.arc(pad + (w - pad * 2) * Math.min(1, gx / this.distance), y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function interp(ts: number[], xs: number[], t: number): number {
  if (t <= ts[0]) return xs[0];
  for (let i = 1; i < ts.length; i++) {
    if (t <= ts[i]) return xs[i - 1] + ((xs[i] - xs[i - 1]) * (t - ts[i - 1])) / (ts[i] - ts[i - 1]);
  }
  return xs[xs.length - 1];
}
