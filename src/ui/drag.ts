// ドラッグ操作（マウス・タッチ共通）。押したまま threshold px 動いたらドラッグとみなし、動かさなければクリックのまま。
export interface DragHandlers {
  start(): void;
  /** dx, dy：押した位置からの移動量 [px] */
  move(ev: PointerEvent, dx: number, dy: number): void;
  /** 離したとき（pointerup）と、途中で打ち切られたとき（pointercancel） */
  end(ev: PointerEvent): void;
}

let dragged = false;

/** ドラッグを終えた直後の click か（その click は操作として扱わない） */
export const justDragged = (): boolean => dragged;

/** pointerdown の中で呼ぶ */
export function trackDrag(down: PointerEvent, threshold: number, h: DragHandlers): void {
  let moving = false;
  const move = (ev: PointerEvent) => {
    const dx = ev.clientX - down.clientX;
    const dy = ev.clientY - down.clientY;
    if (!moving) {
      if (Math.hypot(dx, dy) < threshold) return;
      moving = true;
      h.start();
    }
    h.move(ev, dx, dy);
  };
  const end = (ev: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    if (!moving) return;
    dragged = true;
    setTimeout(() => (dragged = false), 0);
    h.end(ev);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}
