/** HTML に埋め込む文字列のエスケープ */
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** index.html に必ずある要素を id で取る */
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
