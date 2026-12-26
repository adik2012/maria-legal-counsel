// Имя и телефон: сервер (send.php) и маска на странице (script.js).
// node scripts/test_inputs.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(fs.readFileSync(path.join(root, "data", "app.json"), "utf8"));
const site = fs.mkdtempSync(path.join(os.tmpdir(), "case4-in-"));
const storage = fs.mkdtempSync(path.join(os.tmpdir(), "case4-in-data-"));
fs.mkdirSync(path.join(site, "data"));
fs.writeFileSync(path.join(site, "data", "app.json"), JSON.stringify({ ...config, mode: "live", allowed_hosts: ["case4.example.test"], rate_limit_per_minute: 1000 }));
fs.writeFileSync(path.join(site, "send.php"), fs.readFileSync(path.join(root, "send.php"), "utf8").replaceAll("php://input", "php://stdin"));
fs.writeFileSync(path.join(site, "pre.php"), '<?php $_SERVER["REQUEST_METHOD"]="POST"; $_SERVER["CONTENT_TYPE"]="application/json"; $_SERVER["HTTP_ORIGIN"]="https://case4.example.test"; $_SERVER["REMOTE_ADDR"]="198.51.100.7";');

let counter = 0;
const send = (name, phone) => {
  const request = {
    customer: { name, phone, email: "a@b.ru", comment: "" },
    city: "Иркутск", contact_slot: config.time_slots[0].value, deadline: "",
    disputeCategory: Object.keys(config.calculator.category_multiplier)[0],
    workFormat: Object.keys(config.options)[0],
    urgency: Object.keys(config.calculator.urgency_multiplier)[0],
    items: [{ code: config.calculator.document_codes[0], qty: 1 }],
    request_id: `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
    consents: Object.fromEntries(config.required_consents.map((key) => [key, true])),
    acknowledgements: Object.fromEntries(config.required_acknowledgements.map((key) => [key, true])),
  };
  const out = spawnSync("php", ["-d", "auto_prepend_file=pre.php", "send.php"],
    { cwd: site, input: JSON.stringify(request), env: { ...process.env, APP_STORAGE_DIR: storage }, encoding: "utf8" }).stdout;
  try { return JSON.parse(out); } catch { return { raw: out }; }
};

// Берем из script.js функцию маски и даем ей поддельное поле ввода.
const mask = (typed) => {
  const source = fs.readFileSync(path.join(root, "script.js"), "utf8");
  const start = source.indexOf("function initPhoneMask()");
  const end = source.indexOf("\n  }", start) + 4;
  const handlers = {};
  const input = { value: "", addEventListener: (type, handler) => { handlers[type] = handler; } };
  new Function("$", `${source.slice(start, end)}; initPhoneMask();`)(() => input);
  for (const char of typed) { input.value += char; handlers.input(); }
  return input.value;
};

let failed = 0;
let total = 0;
const check = (title, ok) => {
  total += 1;
  if (!ok) failed += 1;
  console.log(`[${ok ? "OK  " : "FAIL"}] ${title}`);
};
const rejected = (result, code) => result.errors?.includes(code) === true;

check("обычные имя и телефон приняты", send("Анна-Мария", "+7 (950) 000-00-00").ok === true);
check("имя латиницей принято", send("Li", "+79500000000").ok === true);
check("имя из одних цифр отклонено", rejected(send("12345", "+79500000000"), "INVALID_NAME"));
check("имя из невидимых символов отклонено", rejected(send("\u200B\u200B\u200B", "+79500000000"), "INVALID_NAME"));
check("имя из знаков отклонено", rejected(send("...", "+79500000000"), "INVALID_NAME"));
check("иностранный номер принят", send("Анна", "+995555123456").ok === true);
check("15 цифр приняты", send("Анна", `+${"1".repeat(15)}`).ok === true);
check("16 цифр отклонены", rejected(send("Анна", `+${"1".repeat(16)}`), "INVALID_PHONE"));
check("маска: российский номер с 8", mask("89500000000") === "+7 (950) 000-00-00");
check("маска: российский номер с +7", mask("+79500000000") === "+7 (950) 000-00-00");
check("маска: иностранный номер не переделывается в +7", mask("+995555123456") === "+995555123456");

fs.rmSync(site, { recursive: true, force: true });
fs.rmSync(storage, { recursive: true, force: true });
console.log(`\nИТОГ: провалов ${failed} из ${total}`);
process.exit(failed ? 1 : 0);
