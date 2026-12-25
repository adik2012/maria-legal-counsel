#!/usr/bin/env node
// Политика, .htaccess и поиск секретов. Правила .htaccess вычисляются как регулярные выражения;
// настоящий Apache этот тест не заменяет.
//   node scripts/test_security.mjs              проверки
//   node scripts/test_security.mjs --selftest   каждая намеренная поломка обязана красить свою проверку
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const read = (file) => fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const FILES = Object.fromEntries(["index.html", ".htaccess", "data/.htaccess", "tools/.htaccess", "scripts/check_static.mjs"].map((file) => [file, read(file)]));

// Поле формы -> слова, которыми политика обязана его называть.
const FIELDS = {
  "client-name": "Имя",
  "client-phone": "телефон",
  "client-city": "город",
  "contact-slot": "время звонка",
  "client-message": "описание ситуации"
};

function policyCheck(files) {
  const html = files["index.html"];
  const form = html.slice(html.indexOf('id="request-form"'), html.indexOf("</form>", html.indexOf('id="request-form"')));
  const fields = [...form.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)].map((match) => match[0])
    .filter((tag) => !/class="honeypot"|type="checkbox"/.test(tag));
  const dialog = html.slice(html.indexOf('id="policy-dialog"'), html.indexOf("</dialog>", html.indexOf('id="policy-dialog"')));
  const entered = dialog.match(/<p>[^<]*введенные в форме[^<]*<\/p>/)?.[0] ?? "";
  return fields.length === Object.keys(FIELDS).length
    && fields.every((tag) => { const id = tag.match(/id="([^"]+)"/)?.[1]; return id in FIELDS && entered.includes(FIELDS[id]) && !/\sname=/.test(tag); })
    && html.includes("data-policy-open");
}

function served(files, url) {
  const config = files[".htaccess"];
  const toRegex = (source) => new RegExp(source.replace("(?i)", ""), source.includes("(?i)") ? "i" : "");
  const base = url.split("/").pop();
  for (const [, source] of config.matchAll(/^RedirectMatch 404 "(.+)"$/gm)) if (toRegex(source).test(url)) return false;
  for (const [, source] of config.matchAll(/^<FilesMatch "(.+)">\n\s*Require all denied$/gm)) if (toRegex(source.replaceAll("\\\\", "\\")).test(base)) return false;
  return !(/RewriteRule \^tools/.test(config) && /^\/tools(\/|$)/i.test(url));
}

const BLOCKED = ["/.git/config", "/.GIT/HEAD", "/.github/workflows/tests.yml", "/.vscode/settings.json", "/.env", "/.htaccess",
  "/scripts/test_server.mjs", "/package.json", "/MAP.md", "/tools/purge.php", "/send.php.bak", "/data/app.json~", "/send.php.old", "/build-legal.ps1", "/site.zip"];
const OPEN = ["/", "/index.html", "/script.js", "/js/domain/case4-deadlines.js", "/styles.css", "/data/app.json", "/send.php", "/images/hero-maria.jpg", "/.well-known/acme-challenge/token"];

function htaccessCheck(files) {
  return BLOCKED.every((url) => !served(files, url)) && OPEN.every((url) => served(files, url));
}
function foldersCheck(files) {
  return /^Require all denied$/m.test(files["data/.htaccess"]) && /<Files "app\.json">/.test(files["data/.htaccess"])
    && /^Require all denied$/m.test(files["tools/.htaccess"]) && /^Options -Indexes$/m.test(files[".htaccess"]);
}
function headersCheck(files) {
  return ['X-Content-Type-Options "nosniff"', 'X-Frame-Options "DENY"', 'Referrer-Policy "strict-origin-when-cross-origin"']
    .every((header) => files[".htaccess"].includes(`Header always set ${header}`));
}

// Настоящий сканер из check_static на временной копии репозитория с подброшенным ключом.
function secretsCheck(files) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "case4-secret-"));
  const git = (...args) => spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.test", "-c", "core.autocrlf=false", ...args], { cwd: copy, encoding: "utf8" });
  try {
    const listed = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
    for (const file of listed) {
      if (!fs.existsSync(file)) continue;
      fs.mkdirSync(path.dirname(path.join(copy, file)), { recursive: true });
      fs.copyFileSync(file, path.join(copy, file));
    }
    fs.writeFileSync(path.join(copy, "scripts", "check_static.mjs"), files["scripts/check_static.mjs"]);
    git("init", "-q"); git("add", "-A"); git("commit", "-qm", "copy");
    const scan = () => spawnSync("node", ["scripts/check_static.mjs"], { cwd: copy, encoding: "utf8" });
    if (scan().status !== 0) return false;
    const planted = path.join(copy, "leak.txt");
    fs.writeFileSync(planted, `key = ${"AKIA"}${"QWERTYUIOPASDFGH"}\n`);
    git("add", "-A");
    const inTree = scan();
    git("commit", "-qm", "leak"); fs.rmSync(planted); git("add", "-A"); git("commit", "-qm", "remove");
    const inHistory = scan();
    return [inTree, inHistory].every((result) => result.status !== 0 && `${result.stdout}${result.stderr}`.includes("S11"));
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
}

const CHECKS = {
  "политика называет все поля формы, поля без name": policyCheck,
  ".htaccess: служебное закрыто, сайт открыт": htaccessCheck,
  "папки data и tools закрыты, листинг выключен": foldersCheck,
  "защитные заголовки заданы": headersCheck,
  "поиск секретов ловит ключ в файле и в истории": secretsCheck
};
const [POLICY, ACCESS, FOLDERS, HEADERS, SECRETS] = Object.keys(CHECKS);

// имя: [файл, что заменить, на что, какая проверка обязана покраснеть]
const BREAKS = {
  "policy-field": ["index.html", "удобное время звонка и ", "", POLICY],
  "new-field": ["index.html", "<textarea id=\"client-message\"", "<input id=\"client-passport\"><textarea id=\"client-message\"", POLICY],
  "named-field": ["index.html", "<input id=\"client-name\"", "<input name=\"n\" id=\"client-name\"", POLICY],
  "open-git": [".htaccess", "RedirectMatch 404", "# RedirectMatch 404", ACCESS],
  "open-backups": [".htaccess", "bak|old|", "", ACCESS],
  "close-config": [".htaccess", "bak|old|", "bak|old|json|", ACCESS],
  "open-data": ["data/.htaccess", "Require all denied", "Require all granted", FOLDERS],
  "no-nosniff": [".htaccess", "Header always set X-Content-Type-Options", "# X-Content-Type-Options", HEADERS],
  "scanner-off": ["scripts/check_static.mjs", "\"S11-secret-scan\", path.join(ROOT, \".gitignore\"), 1, `high", "\"S0-off\", path.join(ROOT, \".gitignore\"), 1, `high", SECRETS]
};

let failures = 0;
const report = (ok, label) => { if (!ok) failures++; console.log(`${ok ? "[OK  ]" : "[FAIL]"} ${label}`); };
if (process.argv[2] === "--selftest") {
  for (const [name, [file, from, to, check]] of Object.entries(BREAKS)) {
    const found = FILES[file].includes(from);
    const broken = { ...FILES, [file]: FILES[file].replaceAll(from, () => to) };
    report(found && !CHECKS[check](broken), `поломка ${name} замечена: ${check}`);
  }
  console.log(`\nИТОГ: провалов ${failures} из ${Object.keys(BREAKS).length}`);
} else {
  for (const [name, check] of Object.entries(CHECKS)) report(check(FILES), name);
  console.log(`\nИТОГ: провалов ${failures} из ${Object.keys(CHECKS).length}`);
}
process.exitCode = failures ? 1 : 0;
