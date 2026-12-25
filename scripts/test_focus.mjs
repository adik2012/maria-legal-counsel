// Выбранный клавиатурой элемент не должен прятаться под шапкой и нижней панелью.
// Тест читает styles.css; в браузере перекрытия проверялись отдельно.
// node scripts/test_focus.mjs             проверка проекта
// node scripts/test_focus.mjs --selftest  каждая поломка обязана краснеть
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"), "utf8");
const TARGETS = "a, button, input, select, textarea, summary";

function check(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  // Отделяем общие правила от блока для телефонов (max-width: 700px).
  let base = "";
  let phone = "";
  let depth = 0;
  let header = "";
  let chunk = "";
  for (const char of clean) {
    chunk += char;
    if (char === "{") {
      if (depth === 0) header = chunk;
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        if (!header.includes("@media")) base += chunk;
        else if (/@media\s*\(max-width:\s*700px\)/.test(header)) phone += chunk.slice(chunk.indexOf("{") + 1, -1);
        chunk = "";
      }
    }
  }
  const value = (text, selector, property) => {
    const found = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => m[1].trim() === selector)
      .map((m) => m[2].match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*(\\d+)px`))?.[1])
      .filter(Boolean);
    return Number(found.at(-1) ?? 0);
  };
  return [
    ["на компьютере есть запас под шапкой", value(base, TARGETS, "scroll-margin-top") >= 60],
    ["на телефоне есть запас под шапкой", value(phone, TARGETS, "scroll-margin-top") >= 48],
    ["на телефоне есть запас над нижней панелью", value(phone, "html", "scroll-padding-bottom") >= 92],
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
    ["убран запас на компьютере", "scroll-margin-top: 60px", "scroll-margin-top: 0px"],
    ["убран запас под шапкой на телефоне", "scroll-margin-top: 48px", "scroll-margin-top: 0px"],
    ["убран запас над нижней панелью", "scroll-padding-bottom: 92px", "scroll-padding-bottom: 0px"],
    ["правило закомментировано", /^a, button, input, select, textarea, summary \{[^\r\n]*/m, "/* $& */"],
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
