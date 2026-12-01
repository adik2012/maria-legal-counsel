#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { calcCase4Price } from "../js/domain/case4-pricing.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const countArg = argv.find((argument) => /^\d+$/.test(argument));
const N = countArg ? Number(countArg) : 300;
const SECURITY = argv.includes("--security");
const MUTATE = argv.includes("--mutate");
const SANDBOX_FILES = ["send.php", "data/app.json"];
const MUTATION = { marker: "/*M1*/", replacement: " + 1" };
const TOTAL_KEYS = ["document_kop", "format_kop", "subtotal_kop", "total_kop"];
const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), "utf8"));
const cfg = readJson("data/app.json");
const codes = Object.keys(cfg.calculator.base_price_kop);
const categoryCodes = Object.keys(cfg.calculator.category_multiplier);
const urgencyCodes = Object.keys(cfg.calculator.urgency_multiplier);
const workFormats = Object.keys(cfg.options);
let requestSequence = 0;
let ipSequence = 0;

const nextRequestId = () => {
  requestSequence++;
  return `00000000-0000-4000-8000-${requestSequence.toString(16).padStart(12, "0")}`;
};
const baseRequest = () => ({
  customer: {
    name: "Тест Тестов",
    phone: "+79991234567",
    email: "a@b.ru",
    comment: ""
  },
  city: "Иркутск",
  contact_slot: cfg.time_slots[0].value,
  deadline: "",
  disputeCategory: categoryCodes[0],
  workFormat: workFormats[0],
  urgency: urgencyCodes[0],
  items: [{ code: codes[0], qty: 1 }],
  request_id: nextRequestId(),
  consents: Object.fromEntries(cfg.required_consents.map((consent) => [consent, true])),
  acknowledgements: Object.fromEntries(cfg.required_acknowledgements.map((acknowledgement) => [acknowledgement, true]))
});

let failures = 0;
const fail = (message) => { failures++; console.log(`  [FAIL] ${message}`); };
const pass = (message) => console.log(`  [OK  ] ${message}`);

function makeSandbox(mutation, configureSandbox) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "case4-zt-"));
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), "case4-zt-storage-"));
  for (const relativePath of SANDBOX_FILES) {
    const destination = path.join(dir, relativePath);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(ROOT, relativePath), destination);
  }

  const sandboxConfigPath = path.join(dir, "data", "app.json");
  const sandboxConfig = JSON.parse(fs.readFileSync(sandboxConfigPath, "utf8"));
  sandboxConfig.mode = "live";
  sandboxConfig.allowed_hosts = ["case4.example.test"];
  configureSandbox?.(sandboxConfig);
  fs.writeFileSync(sandboxConfigPath, JSON.stringify(sandboxConfig, null, 2));

  let source = fs.readFileSync(path.join(dir, "send.php"), "utf8");
  if (!source.includes("php://input")) throw new Error("send.php не использует php://input; тестовая подмена невозможна");
  source = source.replaceAll("php://input", "php://stdin");
  if (mutation) {
    if (!source.includes(MUTATION.marker)) throw new Error(`В send.php нет маркера ${MUTATION.marker}`);
    source = source.replace(MUTATION.marker, MUTATION.replacement);
  }
  fs.writeFileSync(path.join(dir, "send.php"), source);
  fs.writeFileSync(
    path.join(dir, "pre.php"),
    '<?php $s=json_decode(getenv("T_SERVER")?:"{}",true)?:[]; $_SERVER["REQUEST_METHOD"]="POST";' +
      'foreach($s as $k=>$v){ if($v===null){unset($_SERVER[$k]);} else {$_SERVER[$k]=$v;} }' +
      'register_shutdown_function(static function(){file_put_contents(getenv("T_STATUS_FILE"),(string)http_response_code());});'
  );
  return { dir, storage, statusPath: path.join(dir, "http-status.txt") };
}

function cleanupSandbox(sandbox) {
  fs.rmSync(sandbox.dir, { recursive: true, force: true });
  fs.rmSync(sandbox.storage, { recursive: true, force: true });
}

function nextTestIp() {
  const thirdOctet = Math.floor(ipSequence / 250);
  const fourthOctet = (ipSequence % 250) + 1;
  ipSequence++;
  return `198.51.${thirdOctet}.${fourthOctet}`;
}

function run(sandbox, input, server = {}, rawBody = null, storageDir = sandbox.storage) {
  const serverEnvironment = {
    REMOTE_ADDR: nextTestIp(),
    HTTP_ORIGIN: "https://case4.example.test",
    CONTENT_TYPE: "application/json",
    ...server
  };
  const processResult = spawnSync("php", ["-d", "auto_prepend_file=pre.php", "send.php"], {
    cwd: sandbox.dir,
    input: rawBody ?? JSON.stringify(input),
    encoding: "utf8",
    env: {
      ...process.env,
      APP_STORAGE_DIR: storageDir,
      T_SERVER: JSON.stringify(serverEnvironment),
      T_STATUS_FILE: sandbox.statusPath
    }
  });
  if (processResult.error) throw new Error(`php-cli недоступен: ${processResult.error.message}`);
  let body = null;
  try {
    body = JSON.parse(processResult.stdout);
  } catch {
    // Keep raw output for the diagnostic below.
  }
  const statusText = fs.existsSync(sandbox.statusPath) ? fs.readFileSync(sandbox.statusPath, "utf8") : "";
  return { body, stdout: processResult.stdout, stderr: processResult.stderr, status: Number(statusText) || 0 };
}

let seed = 12345;
const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const pick = (values) => values[Math.floor(random() * values.length)];

function randomCase() {
  const count = 1 + Math.floor(random() * 4);
  const items = Array.from({ length: count }, () => ({
    code: pick(codes),
    qty: 1 + Math.floor(random() * 5)
  }));
  return {
    ...baseRequest(),
    items,
    disputeCategory: pick(categoryCodes),
    workFormat: pick(workFormats),
    urgency: pick(urgencyCodes)
  };
}

function expectedTotals(request) {
  const totals = calcCase4Price(cfg, request);
  return {
    document_kop: totals.documentCostKop,
    format_kop: totals.formatAddonKop,
    subtotal_kop: totals.subtotalKop,
    total_kop: totals.totalKop
  };
}

function parity(sandbox, count) {
  const orders = new Set();
  let mismatches = 0;
  for (let index = 0; index < count; index++) {
    const request = randomCase();
    const expected = expectedTotals(request);
    const result = run(sandbox, request);
    if (!result.body?.ok || result.status !== 200) {
      mismatches++;
      if (mismatches <= 3) {
        console.log(`    #${index}: сервер отклонил запрос (HTTP ${result.status}): ${(result.stdout || result.stderr).slice(0, 180)}`);
      }
      continue;
    }
    orders.add(result.body.order_number);
    for (const key of TOTAL_KEYS) {
      if (expected[key] !== result.body.totals?.[key]) {
        mismatches++;
        if (mismatches <= 3) console.log(`    #${index} ${key}: JS=${expected[key]} PHP=${result.body.totals?.[key]}`);
      }
    }
  }
  return { mismatches, orders };
}

if (MUTATE) {
  console.log("Мета-тест: изменяем только копию send.php; расчёт должен перестать совпадать.");
  const sandbox = makeSandbox(true);
  const { mismatches } = parity(sandbox, 30);
  cleanupSandbox(sandbox);
  if (mismatches === 0) fail("мутация формулы не обнаружена");
  else pass(`мутация обнаружена (${mismatches} расхождений)`);
  process.exit(failures ? 1 : 0);
}

const sandbox = makeSandbox(false);
console.log(`Паритет JS ⇄ PHP: ${N} случайных наборов`);
const { mismatches, orders } = parity(sandbox, N);
if (mismatches) fail(`расхождений или отказов: ${mismatches}`);
else pass("серверные totals совпали с доменным расчётом до копейки");
if (orders.size !== N) fail(`уникальных номеров заказов ${orders.size} из ${N}`);
else pass("номера заказов уникальны");

const pdnDir = path.join(sandbox.storage, "pdn");
const pdnFiles = fs.existsSync(pdnDir) ? fs.readdirSync(pdnDir) : [];
if (pdnFiles.length !== N) fail(`файлов ПДн ${pdnFiles.length}, ожидалось ${N}`);
else pass("создано по одному файлу ПДн на принятый запрос");
if (process.platform !== "win32" && pdnFiles.length) {
  const permissions = fs.statSync(path.join(pdnDir, pdnFiles[0])).mode & 0o777;
  if (permissions !== 0o640) fail(`права файла ПДн ${permissions.toString(8)}, ожидалось 640`);
  else pass("права файла ПДн — 0640");
}

if (SECURITY) {
  console.log("Проверки отказов и защит");
  const expectError = (name, code, mutate, server = {}, rawBody = null) => {
    const request = baseRequest();
    mutate?.(request);
    const result = run(sandbox, request, server, rawBody);
    const expectedStatus = {
      BAD_JSON: 400,
      REJECTED: 400,
      METHOD_NOT_ALLOWED: 405,
      UNSUPPORTED_MEDIA_TYPE: 415,
      PAYLOAD_TOO_LARGE: 413,
      ORIGIN_MISMATCH: 403,
      RATE_LIMIT_EXCEEDED: 429
    }[code] ?? 422;
    if (result.body?.ok === false && result.body.errors?.includes(code) && result.status === expectedStatus) {
      pass(`${name} → HTTP ${expectedStatus} ${code}`);
    } else {
      fail(`${name}: ожидался HTTP ${expectedStatus} ${code}, получено HTTP ${result.status}: ${(result.stdout || result.stderr).slice(0, 160)}`);
    }
  };

  expectError("неизвестный код услуги", "UNKNOWN_CODE", (request) => { request.items = [{ code: "UNKNOWN", qty: 1 }]; });
  expectError("qty 1e9", "INVALID_QTY", (request) => { request.items[0].qty = 1e9; });
  expectError("qty отрицательный", "INVALID_QTY", (request) => { request.items[0].qty = -5; });
  expectError("qty строкой", "INVALID_QTY", (request) => { request.items[0].qty = "2"; });
  expectError("qty дробный", "INVALID_QTY", (request) => { request.items[0].qty = 1.5; });
  expectError("сумма дубликатов выше max_qty", "INVALID_QTY", (request) => {
    request.items = [{ code: codes[0], qty: cfg.max_qty }, { code: codes[0], qty: 1 }];
  });
  expectError("недопустимая категория", "INVALID_DISPUTE_CATEGORY", (request) => { request.disputeCategory = "unknown"; });
  expectError("неизвестный код документа", "UNKNOWN_CODE", (request) => { request.items = [{ code: "unknown", qty: 1 }]; });
  expectError("недопустимый формат", "INVALID_WORK_FORMAT", (request) => { request.workFormat = "unknown"; });
  expectError("недопустимая срочность", "INVALID_URGENCY", (request) => { request.urgency = "unknown"; });
  expectError("недопустимый временной слот", "INVALID_CONTACT_SLOT", (request) => { request.contact_slot = "00:00–01:00"; });
  expectError("XSS в email", "INVALID_EMAIL", (request) => { request.customer.email = "<img/src=x>@example.test"; });
  expectError("email с пробелом", "INVALID_EMAIL", (request) => { request.customer.email = "a b@example.test"; });
  expectError("слишком длинный комментарий", "INVALID_COMMENT", (request) => {
    request.customer.comment = "x".repeat(cfg.max_comment_chars + 1);
  });
  expectError("управляющие символы в имени", "INVALID_NAME", (request) => { request.customer.name = "\t=1+1"; });
  expectError("несуществующая дата", "INVALID_DEADLINE", (request) => { request.deadline = "2024-02-31"; });
  expectError("consents не объект", "INVALID_CONSENTS", (request) => { request.consents = "yes"; });
  expectError("согласие вне белого списка", "INVALID_CONSENTS", (request) => { request.consents = { unexpected: true }; });
  expectError("acknowledgements не объект", "INVALID_ACKNOWLEDGEMENTS", (request) => { request.acknowledgements = "yes"; });
  expectError("подтверждение демо отсутствует", "ACKNOWLEDGEMENT_MISSING_DEMO_MODE", (request) => { request.acknowledgements.demo_mode = false; });
  expectError("подтверждение вне белого списка", "INVALID_ACKNOWLEDGEMENTS", (request) => { request.acknowledgements.unexpected = true; });
  expectError("имя выше лимита", "INVALID_NAME", (request) => { request.customer.name = "А".repeat(cfg.max_name_chars + 1); });
  expectError("чужой Origin", "ORIGIN_MISMATCH", null, { HTTP_ORIGIN: "https://evil.example.test" });
  expectError("отсутствующий Origin", "ORIGIN_MISMATCH", null, { HTTP_ORIGIN: null });
  expectError(
    "тело больше max_body_bytes",
    "PAYLOAD_TOO_LARGE",
    null,
    {},
    JSON.stringify({ ...baseRequest(), padding: "x".repeat(cfg.max_body_bytes + 1) })
  );
  expectError("honeypot", "REJECTED", (request) => { request.website = "spam"; });
  expectError("метод GET", "METHOD_NOT_ALLOWED", null, { REQUEST_METHOD: "GET" });
  const publicStoragePath = path.join(sandbox.dir, "public-storage");
  const publicStorageResult = run(sandbox, baseRequest(), {}, null, publicStoragePath);
  if (publicStorageResult.status === 500
    && publicStorageResult.body?.errors?.includes("STORAGE_ERROR")
    && !fs.existsSync(publicStoragePath)) {
    pass("APP_STORAGE_DIR внутри webroot отклонён до создания каталога");
  } else {
    fail(`публичный каталог хранения создан либо не отклонён (HTTP ${publicStorageResult.status})`);
  }
  expectError("битый JSON", "BAD_JSON", null, {}, "{");
  expectError("неподдерживаемый Content-Type", "UNSUPPORTED_MEDIA_TYPE", null, { CONTENT_TYPE: "text/plain" });
  const deepJson = `{"deep":${"[".repeat(16)}0${"]".repeat(16)}}`;
  expectError("превышена глубина JSON", "BAD_JSON", null, {}, deepJson);
  expectError("неверный request_id", "INVALID_REQUEST_ID", (request) => { request.request_id = "../bad"; });

  for (const [label, configure] of [
    ["нулевая цена известного документа", (config) => { config.calculator.base_price_kop[codes[0]] = 0; }],
    ["отсутствующая цена известного документа", (config) => { delete config.calculator.base_price_kop[codes[0]]; }],
    ["нецелая цена известного документа", (config) => { config.calculator.base_price_kop[codes[0]] = 1.5; }]
  ]) {
    const badCatalogSandbox = makeSandbox(false, configure);
    const badCatalogResult = run(badCatalogSandbox, baseRequest());
    if (badCatalogResult.status === 422 && badCatalogResult.body?.ok === false && badCatalogResult.body.errors?.includes("PRICE_UNAVAILABLE")) {
      pass(`${label} → PRICE_UNAVAILABLE`);
    } else {
      fail(`${label}: ожидался PRICE_UNAVAILABLE, получено ${(badCatalogResult.stdout || badCatalogResult.stderr).slice(0, 160)}`);
    }
    cleanupSandbox(badCatalogSandbox);
  }

  const ownOrigin = run(sandbox, baseRequest(), { HTTP_ORIGIN: "https://case4.example.test" });
  ownOrigin.body?.ok ? pass("разрешённый Origin принят") : fail("разрешённый Origin отклонён");

  const rateResults = [];
  for (let index = 0; index < cfg.rate_limit_per_minute + 2; index++) {
    rateResults.push(run(sandbox, baseRequest(), { REMOTE_ADDR: "203.0.113.77" }));
  }
  const allowedCount = rateResults.filter((result) => result.status === 200 && result.body?.ok).length;
  const finalRateError = rateResults.at(-1);
  if (allowedCount === cfg.rate_limit_per_minute && finalRateError.status === 429
    && finalRateError.body?.errors?.includes("RATE_LIMIT_EXCEEDED")) {
    pass(`rate-limit: ${allowedCount} запросов разрешены, затем HTTP 429`);
  } else {
    fail(`rate-limit: разрешены ${allowedCount}, последний ответ HTTP ${finalRateError.status} ${(finalRateError.body?.errors ?? []).join(",")}`);
  }

  const tampered = run(sandbox, { ...baseRequest(), doc_version: "tampered-version" });
  const eventPath = path.join(sandbox.storage, "events.jsonl");
  const events = fs.readFileSync(eventPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  if (tampered.status === 200 && tampered.body?.ok && events.at(-1).doc_version === cfg.legal_doc_version) {
    pass("doc_version взят из серверного конфига");
  } else {
    fail("doc_version клиента принят либо запрос отклонён");
  }

  const duplicateRequest = baseRequest();
  const first = run(sandbox, duplicateRequest).body;
  const duplicate = run(sandbox, duplicateRequest).body;
  const duplicateResult = run(sandbox, duplicateRequest);
  if (first?.ok && duplicate?.ok && first.order_number === duplicate.order_number
    && duplicateResult.status === 200
    && JSON.stringify(Object.keys(duplicateResult.body).sort()) === JSON.stringify(["ok", "order_number", "totals"])
    && !Object.prototype.hasOwnProperty.call(duplicate, "duplicate")) {
    pass("повтор request_id возвращает тот же заказ без внутреннего флага");
  } else {
    fail("идемпотентность не сработала");
  }

  const eventText = fs.readFileSync(eventPath, "utf8");
  if (["Тест Тестов", "+79991234567", "a@b.ru"].some((value) => eventText.includes(value))) {
    fail("в events.jsonl обнаружены персональные данные");
  } else {
    pass("events.jsonl не содержит тестовых персональных данных");
  }

  const forgedPrices = run(sandbox, {
    ...baseRequest(),
    client_price: 1,
    client_total: 1
  });
  if (forgedPrices.status === 200 && forgedPrices.body?.ok && forgedPrices.body.totals.total_kop !== 1) {
    pass("переданные клиентом суммы не влияют на серверный расчёт");
  } else {
    fail("сервер принял сумму клиента или отклонил валидный расчёт");
  }

  const phpSource = fs.readFileSync(path.join(ROOT, "send.php"), "utf8");
  const sanitizer = phpSource.match(/function neutralizeSpreadsheetPrefix\(string \$value\): string\s*\{[\s\S]*?\n\}/)?.[0];
  const logger = phpSource.match(/function logInternalError\(Throwable \$error\): void\s*\{[\s\S]*?\n\}/)?.[0];
  if (!sanitizer || !logger) {
    fail("не найдены функции нейтрализации CSV/Log Injection");
  } else {
    const probeValues = ["=formula", "+formula", "-formula", "@formula", "\tformula", "\rformula", "safe"];
    const phpProbe = `${sanitizer}\n${logger}\n$values=${JSON.stringify(probeValues)};` +
      `foreach($values as $value){echo base64_encode(neutralizeSpreadsheetPrefix($value)),\"\\n\";}` +
      `logInternalError(new RuntimeException(\"=formula\\r\\n@next\\t+last\"));`;
    const probe = spawnSync("php", ["-r", phpProbe], { encoding: "utf8" });
    const expectedLines = probeValues.map((value) => Buffer.from(
      ["=", "+", "-", "@", "\t", "\r"].some((prefix) => value.startsWith(prefix)) ? `'${value}` : value
    ).toString("base64"));
    const expectedLog = "send.php: '=formula  @next +last";
    if (probe.error || probe.status !== 0
      || probe.stdout.trim().split(/\r?\n/).join("\n") !== expectedLines.join("\n")
      || probe.stderr.trim() !== expectedLog) {
      fail(`CSV/Log Injection probe failed (exit ${probe.status}): ${probe.stderr.trim()}`);
    } else {
      pass("CSV prefixes = + - @ TAB CR neutralized; CR/LF/TAB log breaks flattened");
    }
  }
}

cleanupSandbox(sandbox);
console.log(failures ? `\nИТОГ: провалов ${failures}` : "\nИТОГ: всё зелёное");
process.exit(failures ? 1 : 0);
