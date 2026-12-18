// 画面の明るさ（自動・ライト・ダーク）。自動は OS の設定に従う。選んだ値はブラウザに保存する。
export type ThemePref = "auto" | "light" | "dark";

const KEY = "ev-sim-theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");
const listeners: ((dark: boolean) => void)[] = [];

let pref: ThemePref = (["auto", "light", "dark"] as const).find((p) => p === localStorage.getItem(KEY)) ?? "auto";

export const getThemePref = (): ThemePref => pref;
export const isDark = (): boolean => pref === "dark" || (pref === "auto" && media.matches);

function apply(): void {
  if (pref === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = pref;
  const d = isDark();
  for (const f of listeners) f(d);
}

export function setThemePref(p: ThemePref): void {
  pref = p;
  localStorage.setItem(KEY, p);
  apply();
}

export function onThemeChange(f: (dark: boolean) => void): void {
  listeners.push(f);
}

media.addEventListener("change", () => {
  if (pref === "auto") apply();
});
apply();
