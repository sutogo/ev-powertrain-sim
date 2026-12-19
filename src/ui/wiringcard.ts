// 配線の欄（かんたん画面）：電線の太さと保護の電流を選び、電圧降下・発熱・太さの判定を出す。
import { CABLE_SIZES_MM2, checkCable, nextFuse, SHORT_TIME_FACTOR } from "../sim/wiring";
import type { SimResult } from "../sim/types";
import { cableLengths } from "./layoutcalc";
import type { AppState } from "./state";

export interface WiringCardDeps {
  getState(): AppState;
  /** 電線の太さが変わった（図の線の太さと計算に効く） */
  onSizeChange(): void;
  /** 保護の電流が変わった（この欄の判定だけに効く） */
  onFuseChange(): void;
  /** 抵抗を計算に入れるかが変わった */
  onIncludeChange(): void;
}

export const wiringCardHtml = (w: AppState["wiring"]): string => `<div class="wiring-card">
          <div class="lc-k">配線（電線の太さの目安）</div>
          <div class="wrun" data-w="dc">
            <div class="wr-head"><b>電池 → インバータ</b><span class="muted small">＋と−の2本</span><select data-wsize="dc" aria-label="直流ケーブルの太さ">${CABLE_SIZES_MM2.map((v) => `<option value="${v}" ${v === w.dc_mm2 ? "selected" : ""}>${v} mm²</option>`).join("")}</select></div>
            <label class="small wr-fuse">保護（ヒューズ・BMS の遮断電流）<input data-wfuse type="number" min="1" step="5" value="${w.fuse_A ?? ""}" placeholder="自動"/> A</label>
            <div class="wr-body small"></div>
          </div>
          <div class="wrun" data-w="ac">
            <div class="wr-head"><b>インバータ → モータ</b><span class="muted small">三相の3本</span><select data-wsize="ac" aria-label="三相ケーブルの太さ">${CABLE_SIZES_MM2.map((v) => `<option value="${v}" ${v === w.ac_mm2 ? "selected" : ""}>${v} mm²</option>`).join("")}</select></div>
            <div class="wr-body small"></div>
          </div>
          <label class="small"><input data-winc type="checkbox" ${w.include ? "checked" : ""}/> 直流ケーブルの抵抗を計算に入れる（電池の内部抵抗に足す）</label>
          <p class="muted small lc-foot">長さは上面図の引き回し×1.25＋0.15 m。許容電流は耐熱ビニル電線・単心・空中配線で連続して流せる控えめな目安（シリコンなど耐熱温度の高い電線はもっと流せるので、使う電線のカタログ値で確かめる）。既定のヒューズは電池の連続放電×1.25。直流の電線は、ヒューズや BMS が電流を止める値に耐える太さにする（計算上のピークではなく）。三相はモータの連続電流で見る。ピーク電流は短時間なら目安の${SHORT_TIME_FACTOR}倍までとみなす。</p>
        </div>`;

export function attachWiringCard(root: HTMLElement, deps: WiringCardDeps): void {
  root.querySelectorAll<HTMLSelectElement>("[data-wsize]").forEach((sel) =>
    sel.addEventListener("change", () => {
      const v = Number(sel.value);
      if (sel.dataset.wsize === "dc") deps.getState().wiring.dc_mm2 = v;
      else deps.getState().wiring.ac_mm2 = v;
      deps.onSizeChange();
    }),
  );
  root.querySelector<HTMLInputElement>("[data-wfuse]")!.addEventListener("input", (e) => {
    const raw = (e.target as HTMLInputElement).value.trim();
    const v = Number(raw);
    if (raw === "") deps.getState().wiring.fuse_A = null;
    else if (v > 0) deps.getState().wiring.fuse_A = v;
    else return;
    deps.onFuseChange();
  });
  root.querySelector<HTMLInputElement>("[data-winc]")!.addEventListener("change", (e) => {
    deps.getState().wiring.include = (e.target as HTMLInputElement).checked;
    deps.onIncludeChange();
  });
}

/** 配線の欄：長さ・ピーク電流から電圧降下と発熱、太さの判定 */
export function renderWiringCard(root: HTMLElement, st: AppState, r: SimResult): void {
  const len = cableLengths(st);
  // 直流：電線はヒューズ・BMS が電流を止める値に耐える太さにする。
  // 既定のヒューズは「電池の連続放電電流×1.25」を市販の定格に切り上げた値（短いパルスはヒューズの溶断特性の内側で通す）
  const autoFuse = nextFuse(st.battery.maxDischargeCurrent_A * 1.25);
  const fuse = st.wiring.fuse_A ?? autoFuse;
  const fuseIn = root.querySelector<HTMLInputElement>("[data-wfuse]");
  if (fuseIn) {
    fuseIn.placeholder = `自動 ${autoFuse}`;
    fuseIn.title = `空欄なら、電池の連続放電電流 ${st.battery.maxDischargeCurrent_A.toFixed(0)} A × 1.25 を市販の定格に切り上げた ${autoFuse} A`;
  }
  // 三相：モータ（無ければインバータ）の連続電流。どちらも無ければピーク値で見る
  const acCont = st.motor.continuousCurrent_A ?? st.inverter.continuousCurrent_A ?? r.peakMotorCurrent_A;
  const runs = [
    { key: "dc", len: len.dc_m, mm2: st.wiring.dc_mm2, peak: r.peakBattCurrent_A, cont: fuse, what: "電池電流" },
    { key: "ac", len: len.ac_m, mm2: st.wiring.ac_mm2, peak: r.peakMotorCurrent_A, cont: acCont, what: "相電流（推定）" },
  ] as const;
  for (const run of runs) {
    const c = checkCable(run.key, run.len, run.mm2, run.peak, run.cont);
    const icon = c.level === "ok" ? "✓" : c.level === "warn" ? "!" : "✕";
    const verdict =
      c.level === "ok"
        ? `太さは足りる（${c.reason}）`
        : c.level === "warn"
          ? `少し細い（${c.reason}）${c.recommend_mm2 ? `。${c.recommend_mm2} mm² 以上が安心` : ""}`
          : `細すぎる（${c.reason}）：${c.recommend_mm2 ? `${c.recommend_mm2} mm² 以上に` : "一番太い 95 mm² でも足りない。並列にするか保護の電流を下げる"}`;
    const body = root.querySelector<HTMLElement>(`.wrun[data-w="${run.key}"] .wr-body`);
    if (!body) continue;
    body.innerHTML = `長さ 約 ${run.len.toFixed(2)} m × ${run.key === "dc" ? 2 : 3} 本・ピーク${run.what} ${run.peak.toFixed(0)} A<br>電圧降下 ${c.drop_V.toFixed(2)} V・発熱 ${c.peakLoss_W.toFixed(1)} W（ピーク時）<br><span class="wv ${c.level}"><b>${icon}</b> ${verdict}</span>`;
  }
}
