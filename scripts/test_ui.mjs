#!/usr/bin/env node
// Сторожевые проверки по тексту CSS и HTML. Верстку они не измеряют: ширины проверяются в браузере.
import fs from "node:fs";

const css = fs.readFileSync("styles.css", "utf8");
const html = fs.readFileSync("index.html", "utf8");
const openMenu = css.match(/\.primary-nav\.is-open \{[^}]*\}/)?.[0] ?? "";
const noteRight = Number(css.match(/\.hero-note \{ position: absolute; right: -(\d+)px/)?.[1]);
const tag = (pattern) => html.match(pattern)?.[0] ?? "";

const CASES = [
  ["меню не position: fixed (иначе backdrop-filter шапки ломает его)", openMenu !== "" && !openMenu.includes("position: fixed")],
  ["карточка героя не выступает за поля страницы", noteRight <= 23],
  ["колонки на телефоне могут сжиматься", /\.hero \{ grid-template-columns: minmax\(0, 1fr\)/.test(css)],
  ["есть правила для экранов уже 360 px", css.includes("@media (max-width: 359px)")],
  ["у списка категорий есть название", tag(/<select id="dispute-category"[^>]*>/).includes("aria-label=")],
  ["предпросмотр доступен с клавиатуры и не объявляется целиком", tag(/<pre id="message-preview"[^>]*>/).includes('tabindex="0"') && !tag(/<pre id="message-preview"[^>]*>/).includes("aria-live")],
  ["заголовок на телефоне уменьшается вместе с экраном", css.includes("font-size: clamp(26px, calc((100vw - 32px) / 11), 56px)")],
  ["часы не объявляются диктором", !tag(/<div class="header-clock"[^>]*>/).includes("aria-live")]
];

let failures = 0;
for (const [label, ok] of CASES) {
  if (!ok) failures++;
  console.log(`${ok ? "[OK  ]" : "[FAIL]"} ${label}`);
}
console.log(`\nИТОГ: провалов ${failures} из ${CASES.length}`);
process.exit(failures ? 1 : 0);
