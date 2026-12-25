// Контраст рамок полей и ссылок подвала (WCAG: рамки 3:1, текст 4,5:1).
// node scripts/test_contrast.mjs             проверка проекта
// node scripts/test_contrast.mjs --selftest  каждая поломка обязана краснеть
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"), "utf8");
const FIELD = 'input:not([type="radio"]):not([type="checkbox"]), select, textarea';

const ratio = (first, second) => {
  const light = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [low, high] = [light(first), light(second)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
};

function check(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
  const tokens = Object.fromEntries([...clean.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
  const color = (body, property) => {
    const value = body?.match(new RegExp(`(?:^|;)\\s*${property}\\s*:[^;]*?(var\\((--[\\w-]+)\\)|#[0-9a-f]{6})`, "i"));
    return value ? (value[2] ? tokens[value[2]] : value[1]) : undefined;
  };
  const enough = (a, b, need) => Boolean(a && b) && ratio(a, b) >= need;

  const field = color(rules.find((r) => r.selector === FIELD)?.body, "border");
  const footer = (state) => {
    const rule = rules.find((r) => r.selector.split(",").map((s) => s.trim())
      .includes(`.site-footer a[href]:${state}:not(.button)`));
    return enough(color(rule?.body, "color"), tokens["--bg-ink"], 4.5);
  };
  const buttonRule = rules.find((r) => r.selector.split(",").map((s) => s.trim()).includes(".site-footer button:hover"));

  return [
    ["рамка поля видна на карточке (3:1)", enough(field, tokens["--bg-surface"], 3)],
    ["рамка поля видна на фоне страницы (3:1)", enough(field, tokens["--bg-paper"], 3)],
    ["ссылка в подвале читается при наведении (4,5:1)", footer("hover")],
    ["ссылка в подвале читается при нажатии (4,5:1)", footer("active")],
    ["кнопка в подвале читается при наведении (4,5:1)", enough(color(buttonRule?.body, "color"), tokens["--bg-ink"], 4.5)],
  ];
}

let failed = 0;
let total = 0;
const report = (ok, title) => {
  total += 1;
  if (!ok) failed += 1;
  console.log(`[${ok ? "OK  " : "FAIL"}] ${title}`);
};

if (process.argv.includes("--selftest")) {
  const breakages = [
    ["светлый цвет рамки", /--border-field:\s*#[0-9a-f]{6}/i, "--border-field: #D9D2C3"],
    ["поле снова со старой рамкой", "solid var(--border-field)", "solid var(--border-line)"],
    ["нет правила для ссылок при наведении", ".site-footer a[href]:hover:not(.button)", ".x"],
    ["нет правила для ссылок при нажатии", ".site-footer a[href]:active:not(.button)", ".x"],
    ["нет правила для кнопки", ".site-footer button:hover", ".x"],
    ["красный текст в подвале", /(\.site-footer button:hover[^{]*\{\s*color:\s*)var\(--bg-paper\)/, "$1var(--accent-seal)"],
  ];
  for (const [title, find, replacement] of breakages) {
    const broken = source.replace(find, replacement);
    report(broken !== source && check(broken).some(([, ok]) => !ok), `поломка поймана: ${title}`);
  }
} else {
  for (const [title, ok] of check(source)) report(ok, title);
}

console.log(`\nИТОГ: провалов ${failed} из ${total}`);
process.exit(failed ? 1 : 0);
