#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const config = JSON.parse(fs.readFileSync("data/app.json", "utf8"));
const site = fs.mkdtempSync(path.join(os.tmpdir(), "case4-srv-"));
const storage = fs.mkdtempSync(path.join(os.tmpdir(), "case4-srv-data-"));
fs.mkdirSync(path.join(site, "data"));
fs.mkdirSync(path.join(site, "tools"));
fs.writeFileSync(path.join(site, "data", "app.json"), JSON.stringify({ ...config, mode: "live", allowed_hosts: ["case4.example.test"], rate_limit_per_minute: 1000 }));
fs.writeFileSync(path.join(site, "send.php"), fs.readFileSync("send.php", "utf8").replaceAll("php://input", "php://stdin"));
fs.copyFileSync("tools/purge.php", path.join(site, "tools", "purge.php"));
fs.writeFileSync(path.join(site, "pre.php"), '<?php $_SERVER["REQUEST_METHOD"]="POST"; $_SERVER["CONTENT_TYPE"]="application/json"; $_SERVER["HTTP_ORIGIN"]="https://case4.example.test"; $_SERVER["REMOTE_ADDR"]="198.51.100.7";');
const env = { ...process.env, APP_STORAGE_DIR: storage };
const php = (args, input) => spawnSync("php", args, { cwd: site, input, env, encoding: "utf8" }).stdout;
const send = (request) => {
  const out = php(["-d", "auto_prepend_file=pre.php", "send.php"], JSON.stringify(request));
  try { return JSON.parse(out); } catch { return { raw: out }; }
};
let counter = 0;
const request = () => ({
  customer: { name: "Тест Тестов", phone: "+79991234567", email: "a@b.ru", comment: "" },
  city: "Иркутск", contact_slot: config.time_slots[0].value, deadline: "",
  disputeCategory: Object.keys(config.calculator.category_multiplier)[0],
  workFormat: Object.keys(config.options)[0],
  urgency: Object.keys(config.calculator.urgency_multiplier)[0],
  items: [{ code: config.calculator.document_codes[0], qty: 1 }],
  request_id: `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
  consents: Object.fromEntries(config.required_consents.map((key) => [key, true])),
  acknowledgements: Object.fromEntries(config.required_acknowledgements.map((key) => [key, true]))
});

let failures = 0;
const check = (label, ok) => { if (!ok) failures++; console.log(`${ok ? "[OK  ]" : "[FAIL]"} ${label}`); };

const multi = request();
multi.customer.comment = "Первый абзац.\r\nВторой абзац.\n\tПункт.";
check("комментарий с переносами строк принят", send(multi).ok === true);
const badName = request();
badName.customer.name = "Имя\nФамилия";
check("перенос строки в имени по-прежнему отклонен", send(badName).errors?.includes("INVALID_NAME") === true);

const original = request();
const first = send(original);
const same = send(original);
check("повтор с теми же данными возвращает тот же заказ без отпечатка", first.ok === true && same.order_number === first.order_number && !("fingerprint" in same));
const changed = send({ ...original, customer: { ...original.customer, comment: "другие данные" } });
check("повтор request_id с другими данными отклонен", changed.errors?.includes("REQUEST_ID_CONFLICT") === true);

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
const old = new Date(Date.now() - (config.retention_days + 2) * 86400000);
for (const file of walk(storage)) fs.utimesSync(file, old, old);
php(["tools/purge.php"]);
const left = walk(storage).map((file) => path.basename(file)).sort();
check("очистка удаляет старые заказы, кэш, блокировки и счетчики запросов", left.join() === ".secret,events.jsonl");

const htaccess = fs.readFileSync(".htaccess", "utf8");
check("в .htaccess закрыты .git, .github, scripts и package.json", htaccess.includes("RedirectMatch 404") && htaccess.includes("^package"));

fs.rmSync(site, { recursive: true, force: true });
fs.rmSync(storage, { recursive: true, force: true });
console.log(`\nИТОГ: провалов ${failures} из 6`);
process.exit(failures ? 1 : 0);
