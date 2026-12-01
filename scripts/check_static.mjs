#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOMAIN_DIR = "js/domain";
const PHP_FILES = ["send.php", "tools/purge.php"];
const CONFIG_FILES = ["data/app.json"];
const SKIP = new Set([
  ".git",
  ".github",
  ".claude",
  "node_modules",
  "fonts",
  "images",
  "templates",
  "storage"
]);

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out);
    else out.push(file);
  }
  return out;
};
const rel = (file) => path.relative(ROOT, file).replaceAll("\\", "/");
const read = (file) => fs.readFileSync(file, "utf8");
const all = walk(ROOT);
const byExt = (...extensions) => all.filter((file) => extensions.includes(path.extname(file)));
const isComment = (line) => /^\s*(\/\/|\*|\/\*|#)/.test(line);

const findings = [];
const add = (level, rule, file, line, message) => findings.push({ level, rule, file: rel(file), line, message });
const scan = (files, expression, level, rule, message, { skipComments = true } = {}) => {
  for (const file of files) {
    read(file).split("\n").forEach((line, index) => {
      if (skipComments && isComment(line)) return;
      if (expression.test(line)) {
        add(level, rule, file, index + 1, `${message} → ${line.trim().slice(0, 110)}`);
      }
    });
  }
};

const jsDomain = all.filter((file) => rel(file).startsWith(`${DOMAIN_DIR}/`) && file.endsWith(".js"));
const php = PHP_FILES.map((file) => path.join(ROOT, file)).filter(fs.existsSync);
const html = byExt(".html");
const clientJs = byExt(".js", ".mjs").filter((file) => !rel(file).startsWith("scripts/"));
const rootHtaccess = path.join(ROOT, ".htaccess");
const dataHtaccess = path.join(ROOT, "data", ".htaccess");
const toolsHtaccess = path.join(ROOT, "tools", ".htaccess");
const cssFile = path.join(ROOT, "styles.css");
const css = fs.existsSync(cssFile) ? read(cssFile) : "";
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";

scan([...jsDomain, ...php], /(\|\||\?\?|\?:)\s*-?(?!0\b)\d/, "ERROR", "S1-fallback-number", "запасное число вместо ключа конфига");
scan(jsDomain, /\b(window|document|localStorage|sessionStorage|fetch|navigator|location)\b/, "ERROR", "S2-domain-purity", "доменный слой трогает браузерное API");
scan([...html, ...byExt(".css"), ...clientJs], /fonts\.(googleapis|gstatic)\.com/, "ERROR", "S3-external-fonts", "внешние шрифты (утечка IP посетителя)", { skipComments: false });
scan([...html, ...clientJs], /(cdn\.jsdelivr|unpkg\.com|cdnjs\.cloudflare)/, "WARN", "S3-cdn", "внешний CDN (CSP script-src 'self' его заблокирует)");

for (const file of html) {
  const contents = read(file);
  const policy = contents.match(/<meta\s+http-equiv=["']Content-Security-Policy["']\s+content="([^"]+)"/i)?.[1];
  if (policy !== CSP) add("ERROR", "S4-csp", file, 1, "meta CSP отсутствует или не совпадает со строгой политикой");
}

scan(php, /\[\s*['"]client_(price|total|sum|amount)['"]\s*\]/, "ERROR", "S5-client-price", "сервер читает значение, присланное клиентом");
scan(clientJs, /(local|session)Storage\.setItem\(\s*[^,)]*(name|fio|phone|tel|e-?mail|address|inn|passport|snils)[^,)]*,/i, "ERROR", "S6-pii-storage", "возможное сохранение ПДн в браузерное хранилище");
scan(clientJs, /(innerHTML|insertAdjacentHTML)[^\n]*\$\{(?![^}]*esc\()/, "WARN", "S7-innerhtml", "подстановка в innerHTML без esc() в той же строке");

const htaccessRequirements = [
  [rootHtaccess, [
    /Header\s+always\s+set\s+Content-Security-Policy\s+"/i,
    /Referrer-Policy\s+"strict-origin-when-cross-origin"/i,
    /X-Frame-Options\s+"DENY"/i,
    /FilesMatch\s+"\(\?i\)\\\.md\$/i,
    /FilesMatch\s+"\^\\\."/i,
    /RewriteRule\s+\^tools/i
  ], "заголовки, блокировка *.md/скрытых файлов и tools/"],
  [dataHtaccess, [
    /Require all denied/i,
    /<Files\s+"app\.json">[\s\S]*?Require all granted/i
  ], "закрытая data/ с доступом только к публичному app.json"],
  [toolsHtaccess, [/Require all denied/i], "закрытая tools/"]
];
for (const [file, expressions, label] of htaccessRequirements) {
  const contents = fs.existsSync(file) ? read(file) : "";
  if (expressions.some((expression) => !expression.test(contents))) {
    add("ERROR", "S8-http-hardening", file, 1, `нет: ${label}`);
  }
}

const indexFile = path.join(ROOT, "index.html");
const indexContents = fs.existsSync(indexFile) ? read(indexFile) : "";
const requestForm = indexContents.match(/<form\b[^>]*id="request-form"[\s\S]*?<\/form>/i)?.[0] ?? "";
const htmlWithoutJsonLd = indexContents
  .replace(/<script\b(?=[^>]*type=["']application\/ld\+json["'])[\s\S]*?<\/script>/gi, "")
  .replace(/<link\b(?=[^>]*rel=["']icon["'])[^>]*href=["']data:[^"']*["'][^>]*>/gi, "");
if (/\sstyle\s*=|<style\b/i.test(indexContents)) {
  add("ERROR", "S7-inline-style", indexFile, 1, "HTML содержит inline-стиль");
}
if (/<(?:script|img|iframe|frame|source|video|audio|link|object|embed)\b[^>]*\b(?:src|href|poster|data)\s*=\s*["']\s*https?:\/\//i.test(htmlWithoutJsonLd)
  || /(?:@import\s+(?:url\()?|url\(\s*)["']?\s*https?:\/\//i.test(css)
  || clientJs.some((file) => /(?:fetch|import|sendBeacon)\s*\(\s*["'`]https?:\/\//i.test(read(file)))) {
  add("ERROR", "S7-external-resources", indexFile, 1, "обнаружен автоматически загружаемый внешний ресурс");
}
if (/\.\s*style(?:\s*(?:\.|\[|=))/.test(clientJs.map(read).join("\n"))) {
  add("ERROR", "S7-inline-style", path.join(ROOT, "script.js"), 1, "клиентский JavaScript записывает inline-стили");
}
if (/\bfonts\.(?:googleapis|gstatic)\.com\b|(?:cdn\.jsdelivr|unpkg\.com|cdnjs\.cloudflare)/i.test(indexContents + css + clientJs.map(read).join("\n"))) {
  add("ERROR", "S7-external-resources", indexFile, 1, "найдена внешняя font/CDN-ссылка");
}
if (/\bname\s*=/.test(requestForm)) {
  add("ERROR", "S6-form-fallback", indexFile, 1, "демо-поля имеют name и могут попасть в нативную отправку формы");
}
const warningOffset = requestForm.indexOf('class="demo-form-notice"');
const nameOffset = requestForm.indexOf('id="client-name"');
const phoneOffset = requestForm.indexOf('id="client-phone"');
const situationOffset = requestForm.indexOf('id="client-message"');
if (warningOffset < 0 || nameOffset < 0 || phoneOffset < 0 || situationOffset < 0
  || warningOffset > nameOffset || warningOffset > phoneOffset || warningOffset > situationOffset
  || !requestForm.includes("Демо: заявка никуда не отправляется. Не вводите реальные имя, телефон и обстоятельства дела.")) {
  add("ERROR", "S6-demo-warning", indexFile, 1, "точное демо-предупреждение должно предшествовать полям имени, телефона и ситуации");
}
if (!indexContents.includes("Демо-проект портфолио: онлайн-запись и расчёт стоимости юридической помощи работают в режиме симуляции")) {
  add("ERROR", "S6-demo-banner", indexFile, 1, "нет согласованного заметного демо-баннера над калькулятором");
}
const messengerControls = indexContents.match(/<div class="messenger-buttons">([\s\S]*?)<\/div>/i)?.[1] ?? "";
if (!["copy-dossier-button", "telegram-button", "whatsapp-button"].every((id) =>
  new RegExp(`id="${id}"[^>]*\\bdisabled\\b[^>]*\\baria-disabled="true"`).test(messengerControls))) {
  add("ERROR", "S2-disabled-channels", indexFile, 1, "копирование, Telegram и WhatsApp должны оставаться выключенными");
}

const publicClient = clientJs.filter((file) => rel(file) === "script.js").map(read).join("\n");
if (!/let\s+ORDER_MODE\s*=\s*["']demo["']/.test(publicClient)) {
  add("ERROR", "S9-demo-mode", path.join(ROOT, "script.js"), 1, "нет fail-closed режима по умолчанию");
}
if (/(?:fetch|XMLHttpRequest|sendBeacon|new URL)\s*\([^)]*send\.php/i.test(publicClient)
  || /\baction=["'][^"']*send\.php/i.test(requestForm)) {
  add("ERROR", "S9-demo-mode", path.join(ROOT, "script.js"), 1, "клиент направляет запрос формы в send.php");
}
const submitStart = publicClient.indexOf("function submitForm(event)");
const honeypotCheckOffset = publicClient.indexOf("honeypot.value.trim()", submitStart);
const statusOffset = publicClient.indexOf("showFormStatus(", submitStart);
const honeypotReturnOffset = publicClient.indexOf("return;", honeypotCheckOffset);
if (honeypotCheckOffset < 0 || statusOffset < 0 || honeypotCheckOffset > statusOffset
  || honeypotReturnOffset < 0 || honeypotReturnOffset > statusOffset
  || !/Заявка не создана/.test(publicClient)) {
  add("ERROR", "S9-demo-mode", path.join(ROOT, "script.js"), 1, "нет проверки honeypot или честного статуса без созданной заявки");
}
if (/sessionStorage\b/.test(publicClient) || !/localStorage\.setItem\(\s*storageKey\s*,\s*JSON\.stringify\(state\)\s*\)/.test(publicClient)) {
  add("ERROR", "S6-pii-storage", path.join(ROOT, "script.js"), 1, "допускается только ограниченное сохранение настроек калькулятора в localStorage");
}
const defaultsMatch = publicClient.match(/const\s+defaults\s*=\s*\{([^}]*)\}/);
const storedKeys = defaultsMatch?.[1].match(/\b([A-Za-z]\w*)\s*:/g)?.map((key) => key.replace(/\s*:$\s*/, "")) ?? [];
if (storedKeys.join(",") !== "docType,disputeCategory,workFormat,urgency") {
  add("ERROR", "S6-pii-storage", path.join(ROOT, "script.js"), 1, "localStorage должен содержать только четыре разрешенные настройки калькулятора");
}
const policyDialog = indexContents.match(/<dialog\b[^>]*id="policy-dialog"[\s\S]*?<\/dialog>/i)?.[0] ?? "";
if (!["имя", "телефон", "город", "описание ситуации", "localStorage", "не отправляются", "не передаются", "хостинг-провайдера"].every((phrase) => policyDialog.toLowerCase().includes(phrase.toLowerCase()))) {
  add("ERROR", "S1-privacy-policy", indexFile, 1, "политика демо должна перечислять поля, локальное хранилище, каналы передачи и технические данные хостинга");
}
const requiredInteractionRules = [
  [/:focus-visible/, "общий видимый фокус"],
  [/button:not\(:disabled\):active/, "нажатое состояние кнопок"],
  [/button:not\(:disabled\):hover/, "наведение на кнопки"],
  [/a\[href\]:active/, "нажатое состояние ссылок"],
  [/:disabled/, "состояние disabled"],
  [/\.service-card:hover/, "наведение на карточку услуги"],
  [/\.service-card:focus-within/, "фокус внутри карточки услуги"],
  [/\.quick-entry-list button:hover/, "наведение на сценарии"],
  [/\.radio-card:hover/, "наведение на варианты калькулятора"],
  [/input:not\(\[type="radio"\]\):not\(\[type="checkbox"\]\):hover/, "наведение на поля"],
  [/input:active:not\(:disabled\)/, "нажатое состояние полей"],
  [/select:hover/, "наведение на списки"],
  [/textarea:hover/, "наведение на описание ситуации"],
  [/\.dialog-close:hover/, "наведение на модальное окно"]
];
for (const [expression, label] of requiredInteractionRules) {
  if (!expression.test(css)) add("ERROR", "D1-interactive-states", cssFile, 1, `нет: ${label}`);
}
if (!/--font-sans:\s*system-ui|@font-face/i.test(css) || /@font-face[^}]*url\(\s*["']?https?:\/\//is.test(css)) {
  add("ERROR", "S7-local-fonts", cssFile, 1, "нужен локальный font stack или локальный @font-face без внешних URL");
}

const expectedCsp = `.htaccess must contain ${CSP}`;
const rootHtaccessContents = fs.existsSync(rootHtaccess) ? read(rootHtaccess) : "";
const headerCsp = rootHtaccessContents.match(/Header\s+always\s+set\s+Content-Security-Policy\s+"([^"]+)"/i)?.[1];
if (headerCsp !== CSP) add("ERROR", "S7-csp-header", rootHtaccess, 1, expectedCsp);

if (php.length) {
  const source = php.map(read).join("\n");
  const required = [
    [/declare\(strict_types=1\)/, "declare(strict_types=1)"],
    [/extension_loaded\(\s*['"]mbstring['"]\s*\)/, "проверка mbstring"],
    [/random_bytes\(/, "random_bytes для идентификаторов"],
    [/fopen\([^;]*['"]x['"]\s*\)/, "атомарная запись fopen(..., 'x')"],
    [/JSON_THROW_ON_ERROR/, "JSON_THROW_ON_ERROR"],
    [/APP_STORAGE_DIR/, "хранилище через APP_STORAGE_DIR"],
    [/resolvePotentialPath\(\$configured\)/, "canonical path check before creating storage"],
    [/isWithinWebRoot\(/, "storage rejected inside web root"],
    [/hash_hmac\(/, "HMAC для хэша IP"],
    [/X-Content-Type-Options/, "заголовок X-Content-Type-Options"],
    [/ini_set\(\s*['"]display_errors['"]\s*,\s*['"]0['"]\s*\)/, "display_errors выключен"],
    [/json_decode\(\$rawBody,\s*true,\s*16/, "глубина JSON ограничена 16"],
    [/CONTENT_TYPE/, "проверка Content-Type"],
    [/HTTP_ORIGIN/, "обязательная проверка Origin"],
    [/required_acknowledgements/, "проверка подтверждений из конфигурации"],
    [/neutralizeSpreadsheetPrefix/, "нейтрализация опасных табличных/лог-префиксов"]
  ];
  for (const [expression, label] of required) {
    if (!expression.test(source)) add("ERROR", "S8-send-php", php[0], 1, `нет: ${label}`);
  }
  if (/display_errors['"]?\s*,\s*['"]?1/.test(source)) {
    add("ERROR", "S8-send-php", php[0], 1, "display_errors включён");
  }
  if (!/^\$catalog\s*=\s*\$config\[['"]calculator['"]\]/m.test(source)
    || !/PRICE_UNAVAILABLE/.test(source)) {
    add("ERROR", "S9-server-catalog", php[0], 1, "PHP должен считать только по конфигурационному каталогу и отказывать при неизвестной цене");
  }
}

for (const configFile of CONFIG_FILES) {
  const file = path.join(ROOT, configFile);
  if (!fs.existsSync(file)) continue;
  const config = JSON.parse(read(file));
  for (const key of ["mode", "legal_doc_version"]) {
    if (!(key in config)) add("ERROR", "S9-config", file, 1, `нет ключа ${key}`);
  }
  if (!Array.isArray(config.calculator?.document_codes)) {
    add("ERROR", "S9-config", file, 1, "нет белого списка document_codes");
  }
  if (!Array.isArray(config.required_acknowledgements)) {
    add("ERROR", "S9-config", file, 1, "нет списка подтверждений, требуемых сервером");
  }
  const documentPrices = [...indexContents.matchAll(/data-document-price="([^"]+)"/g)].map((match) => match[1]);
  const formatPrices = [...indexContents.matchAll(/data-format-price="([^"]+)"/g)].map((match) => match[1]);
  const urgencyPrices = [...indexContents.matchAll(/data-urgency-price="([^"]+)"/g)].map((match) => match[1]);
  const servicePrices = [...indexContents.matchAll(/data-base-price="([^"]+)"/g)].map((match) => match[1]);
  if (documentPrices.length !== config.calculator.document_codes.length
    || documentPrices.some((code) => !config.calculator.document_codes.includes(code))
    || formatPrices.length !== Object.keys(config.options).length
    || formatPrices.some((code) => !Object.prototype.hasOwnProperty.call(config.options, code))
    || urgencyPrices.length !== Object.keys(config.calculator.urgency_multiplier).length
    || urgencyPrices.some((code) => !Object.prototype.hasOwnProperty.call(config.calculator.urgency_multiplier, code))
    || servicePrices.some((code) => !config.calculator.document_codes.includes(code))) {
    add("ERROR", "S9-config", indexFile, 1, "цены интерфейса не соответствуют ключам каталога data/app.json");
  }
  if (/Стоимость: ориентир от \d|<b>\+?[\d ]+ ₽<\/b>|<b>× [\d,]+<\/b>/.test(indexContents)) {
    add("ERROR", "S9-config", indexFile, 1, "в HTML остались дублированные цены или коэффициенты");
  }
  if (config.mode !== "demo") add("ERROR", "S9-config", file, 1, 'публичная конфигурация должна оставаться mode="demo"');
}

const gitSecretPatterns = [
  "-----BEGIN (RSA|EC|OPENSSH|PGP) PRIVATE KEY-----",
  "gh[pousr]_[A-Za-z0-9]{30,}",
  "AKIA[0-9A-Z]{16}"
];
for (const pattern of gitSecretPatterns) {
  for (const [label, args] of [
    ["worktree", ["grep", "-I", "-l", "-E", "-e", pattern, "--"]],
    ["history", ["log", "--all", "--format=%h", "-G", pattern, "--"]]
  ]) {
    const result = spawnSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
    if (result.error || result.status > 1) {
      add("ERROR", "S11-secret-scan", path.join(ROOT, ".gitignore"), 1, `git ${label} scan could not complete`);
    } else if (result.status === 0 && result.stdout.trim()) {
      add("ERROR", "S11-secret-scan", path.join(ROOT, ".gitignore"), 1, `high-confidence secret pattern found in git ${label}`);
    }
  }
}
const gitignore = path.join(ROOT, ".gitignore");
if (!fs.existsSync(gitignore) || !/^\s*\.env\.\*/m.test(read(gitignore)) || !/^\s*\/storage\/?$/m.test(read(gitignore))) {
  add("ERROR", "S11-repository", gitignore, 1, "игнорируйте env-конфигурацию и серверное хранилище");
}

for (const finding of findings) {
  console.log(`${finding.level.padEnd(5)} ${finding.rule.padEnd(20)} ${finding.file}:${finding.line}  ${finding.message}`);
}
const errors = findings.filter((finding) => finding.level === "ERROR").length;
console.log(`\ncheck_static: ERROR ${errors}, WARN ${findings.length - errors}`);
process.exit(errors ? 1 : 0);
