// 走行の再生：再生位置を進め、走行画面・数値・グラフのカーソルを描く。
import { sampleAt } from "../sim/simulate";
import type { SimResult } from "../sim/types";
import type { ChartSet } from "./charts";
import { $ } from "./html";
import { GROUP_COLOR, LIMIT_GROUP, LIMIT_LABEL } from "./labels";
import type { TrackView } from "./track";

export interface PlaybackDeps {
  getResult(): SimResult | null;
  /** 比較用に残した構成の結果 */
  getRival(): SimResult | null;
  /** 数値を車速と距離だけにするか（かんたん画面） */
  isBrief(): boolean;
  track: TrackView;
  charts: ChartSet;
}

const lastTime = (r: SimResult) => r.samples[r.samples.length - 1].t;

export class Playback {
  private t = 0;
  private playing = false;
  private rate = 1;
  private lastFrame = 0;

  constructor(private deps: PlaybackDeps) {
    $("play").addEventListener("click", () => {
      if (this.playing) {
        this.playing = false;
        this.draw();
      } else this.play();
    });
    $("restart").addEventListener("click", () => {
      this.t = 0;
      this.play();
    });
    $<HTMLInputElement>("scrub").addEventListener("input", (e) => {
      this.playing = false;
      this.t = (Number((e.target as HTMLInputElement).value) / 1000) * this.endTime();
      this.draw();
    });
    $<HTMLSelectElement>("rate").addEventListener("change", (e) => {
      this.rate = Number((e.target as HTMLSelectElement).value);
    });
  }

  /** 止めて最初に戻す（描き直しは refresh で） */
  reset(): void {
    this.t = 0;
    this.playing = false;
  }

  /** 計算し直したあとに呼ぶ。再生位置を新しい走行時間に収めて描き直す */
  refresh(): void {
    this.t = Math.min(this.t, this.endTime());
    this.draw();
  }

  private endTime(): number {
    const result = this.deps.getResult();
    if (!result) return 0;
    const rival = this.deps.getRival();
    return rival ? Math.max(lastTime(result), lastTime(rival)) : lastTime(result);
  }

  private draw(): void {
    const result = this.deps.getResult();
    if (!result) return;
    const { track, charts } = this.deps;
    const end = this.endTime();
    const s = sampleAt(result.samples, this.t);
    const finished = this.t >= end - 1e-9 && result.timeToDistance_s != null;
    track.draw(s, finished, result.timeToDistance_s);
    const g = LIMIT_GROUP[s.limit];
    $("hud").innerHTML = this.deps.isBrief()
      ? `<span class="k">車速</span><span class="v big">${(s.v * 3.6).toFixed(1)} <small>km/h</small></span>
       <span class="k">距離</span><span class="v">${s.x.toFixed(1)} m</span>`
      : `
    <span class="k">車速</span><span class="v big">${(s.v * 3.6).toFixed(1)} <small>km/h</small></span>
    <span class="k">距離</span><span class="v">${s.x.toFixed(1)} m</span>
    <span class="k">バッテリ電流</span><span class="v">${s.battCurrent_A.toFixed(0)} A</span>
    <span class="k">端子電圧</span><span class="v">${s.battVoltage_V.toFixed(1)} V</span>
    <span class="k">バッテリ出力</span><span class="v">${s.battPower_kW.toFixed(2)} kW</span>
    <span class="k">モータ</span><span class="v">${s.motorSpeed_rpm.toFixed(0)} rpm / ${s.motorTorque_Nm.toFixed(1)} Nm</span>
    <span class="lim"><i style="background:${GROUP_COLOR[g]}"></i>制限：${LIMIT_LABEL[s.limit]}</span>`;
    $("clock").textContent = `${this.t.toFixed(2)} s`;
    $<HTMLInputElement>("scrub").value = String(end > 0 ? Math.round((this.t / end) * 1000) : 0);
    charts.setCursor(this.t, s.v * 3.6, s.motorSpeed_rpm);
    $("play").textContent = this.playing ? "❚❚ 一時停止" : finished ? "▶ もう一度" : "▶ 走らせる";
  }

  private tick = (now: number): void => {
    if (!this.playing) return;
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.t += dt * this.rate;
    if (this.t >= this.endTime()) {
      this.t = this.endTime();
      this.playing = false;
    }
    this.draw();
    if (this.playing) requestAnimationFrame(this.tick);
  };

  private play(): void {
    if (this.t >= this.endTime()) this.t = 0;
    this.playing = true;
    this.lastFrame = performance.now();
    requestAnimationFrame(this.tick);
  }
}
