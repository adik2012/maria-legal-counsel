// Критерий 7: внешние ресурсы и CSP.
// node scripts/test_external_resources.mjs             проверка проекта
// node scripts/test_external_resources.mjs --selftest  каждая поломка обязана краснеть
import { readFileSync, readdirSync, existsSync, mkdtempSync, cpSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";

// Чужой адрес: со схемой http/https/ws/wss или начинающийся с //
const isExternal = (url) => /^(?:(?:https?|wss?|ftp):|\/\/)/i.test(url.trim().replace(/\\/g, "/"));

const read = (root, path) => readFileSync(join(root, path), "utf8");
const list = (root, dir, ext) => !existsSync(join(root, dir)) ? [] :
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = dir === "." ? entry.name : `${dir}/${entry.name}`;
    if (entry.isDirectory()) return dir === "." ? [] : list(root, path, ext);
    return entry.name.endsWith(ext) ? [path] : [];
  });

function tags(html) {
  const clean = html.replace(/<!--[\s\S]*?-->/g, "");
  const tag = /<([a-z][\w-]*)((?:[\s/]+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)[\s/]*>/gi;
  return [...clean.matchAll(tag)].map((match) => {
    const attrs = {};
    for (const a of match[2].matchAll(/([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? "";
    }
    return { name: match[1].toLowerCase(), attrs };
  });
}

function check(root) {
  const html = list(root, ".", ".html").flatMap((file) => tags(read(root, file)).map((t) => ({ ...t, file })));
  const css = list(root, ".", ".css").map((file) => [file, read(root, file).replace(/\/\*[\s\S]*?\*\//g, "")]);
  const js = [...list(root, ".", ".js"), ...list(root, "js", ".js")].map((file) => [file, read(root, file)]);
  const results = [];
  const add = (id, title, bad) => results.push({ id, title, bad });
  const where = (t, what) => `${t.file}: <${t.name}> ${what}`;

  add("html-external", "HTML ничего не загружает с чужих адресов", html.flatMap((t) => {
    const urls = [t.attrs.src, t.attrs.poster, t.name === "object" ? t.attrs.data : undefined];
    if (t.name === "link" && !/^(canonical|alternate)$/i.test(t.attrs.rel ?? "")) urls.push(t.attrs.href);
    if (["image", "use"].includes(t.name)) urls.push(t.attrs.href, t.attrs["xlink:href"]);
    for (const set of [t.attrs.srcset, t.attrs.imagesrcset]) {
      if (set) urls.push(...set.split(",").map((part) => part.trim().split(/\s+/)[0]));
    }
    if (t.name === "meta" && /refresh/i.test(t.attrs["http-equiv"] ?? "")) {
      urls.push(t.attrs.content?.split(/url\s*=/i)[1]);
    }
    return urls.filter((u) => u && isExternal(u)).map((u) => where(t, u));
  }));

  add("html-inline", "в HTML нет inline-скриптов, стилей и обработчиков", html.flatMap((t) => {
    const bad = [];
    if (t.name === "script" && !("src" in t.attrs) && t.attrs.type !== "application/ld+json") bad.push(where(t, "без src"));
    if (t.name === "style") bad.push(where(t, "блок стилей"));
    for (const [name, value] of Object.entries(t.attrs)) {
      if (name === "style" || name.startsWith("on")) bad.push(where(t, `атрибут ${name}`));
      if (/^\s*javascript:/i.test(value)) bad.push(where(t, "ссылка javascript:"));
    }
    return bad;
  }));

  add("form-action", "форма не отправляет данные на чужой адрес", html
    .flatMap((t) => [t.attrs.action, t.attrs.formaction].filter((u) => u && isExternal(u)).map((u) => where(t, u))));

  add("css-external", "CSS ничего не загружает с чужих адресов", css.flatMap(([file, text]) =>
    [...text.matchAll(/url\(\s*["']?([^"')]+)|@import\s+["']([^"']+)/gi)]
      .map((m) => m[1] ?? m[2]).filter(isExternal).map((u) => `${file}: ${u}`)));

  add("js-external", "в JS нет чужих адресов", js.flatMap(([file, text]) =>
    [...text.matchAll(/["'`(=]\s*((?:(?:https?|wss?):)?\/\/[a-z0-9-]+\.[a-z0-9.-]+)/gi)]
      .map((m) => `${file}: ${m[1]}`)));

  add("js-inline", "JS не создаёт inline-стили, обработчики и код из строк", js.flatMap(([file, text]) =>
    [...text.matchAll(/<[a-z][^<>`]*\s(?:style|on[a-z]+)\s*=|setAttribute\(\s*["'`](?:style|on[a-z]+)["'`]|\beval\s*\(|\bnew\s+Function\b/gi)]
      .map((m) => `${file}: ${m[0].slice(0, 60)}`)));

  const metas = tags(read(root, "index.html"))
    .filter((t) => t.name === "meta" && /^content-security-policy$/i.test(t.attrs["http-equiv"] ?? ""));
  add("csp-meta", "в index.html ровно одна строгая CSP",
    metas.length === 1 && metas[0].attrs.content === CSP ? [] : [`найдено: ${metas.length}, или текст отличается`]);

  const active = (file) => read(root, file).split(/\r?\n/).map((l) => l.trim())
    .filter((l) => !l.startsWith("#") && /Content-Security-Policy/i.test(l));
  const rootLines = active(".htaccess");
  add("csp-header", "в .htaccess ровно одна действующая строгая CSP",
    rootLines.length === 1 && rootLines[0] === `Header always set Content-Security-Policy "${CSP}"` ? [] :
      [`действующих строк: ${rootLines.length}, или текст отличается`]);

  add("csp-override", "вложенные .htaccess не меняют CSP", ["data/.htaccess", "tools/.htaccess"]
    .filter((file) => existsSync(join(root, file)) && active(file).length > 0));

  return results;
}

// [название, файл, что найти (null = дописать в конец), на что заменить, какая проверка обязана упасть]
const BREAKAGES = [
  ["картинка с чужого адреса", "index.html", "</body>", '<img src="https://evil.example/p.png" alt=""></body>', "html-external"],
  ["картинка через //", "index.html", "</body>", '<img src="//evil.example/p.png" alt=""></body>', "html-external"],
  ["чужой адрес в srcset", "index.html", "</body>", '<img src="a.png" srcset="a.png 1x, https://evil.example/b.png 2x" alt=""></body>', "html-external"],
  ["чужой скрипт", "index.html", "</body>", '<script src="https://evil.example/a.js"></script></body>', "html-external"],
  ["чужой шрифт через link", "index.html", "</head>", '<link rel="stylesheet" href="//evil.example/f.css"></head>', "html-external"],
  ["inline-скрипт", "index.html", "</body>", "<script>alert(1)</script></body>", "html-inline"],
  ["inline onclick", "index.html", "</body>", '<button onclick="x()">x</button></body>', "html-inline"],
  ["style= в HTML", "index.html", "</body>", '<p style="color:red">x</p></body>', "html-inline"],
  ["форма на чужой сайт", "index.html", 'id="request-form"', 'id="request-form" action="https://evil.example/"', "form-action"],
  ["чужой url() в CSS", "styles.css", null, "\nbody{background:url(//evil.example/b.png)}\n", "css-external"],
  ["чужой @import", "styles.css", null, '\n@import "https://evil.example/a.css";\n', "css-external"],
  ["чужой fetch", "script.js", null, '\nfetch("https://evil.example/c");\n', "js-external"],
  ["чужой пиксель в модуле", "js/ui/esc.js", null, '\nnew Image().src = `//evil.example/p`;\n', "js-external"],
  ["style= в разметке из JS", "script.js", "<li>${esc(item)}", '<li style="color:red">${esc(item)}', "js-inline"],
  ["eval", "script.js", null, '\neval("1");\n', "js-inline"],
  ["ослаблена CSP в meta", "index.html", "script-src 'self';", "script-src 'self' 'unsafe-inline';", "csp-meta"],
  ["CSP в .htaccess закомментирована", ".htaccess", "Header always set Content-Security-Policy", "# Header always set Content-Security-Policy", "csp-header"],
  ["вторая CSP ниже первой", ".htaccess", null, '\nHeader always set Content-Security-Policy "default-src *"\n', "csp-header"],
  ["CSP снимается в data/.htaccess", "data/.htaccess", null, "\nHeader always unset Content-Security-Policy\n", "csp-override"],
];

// Это разрешено: тест не должен краснеть зря.
const ALLOWED = [
  ["обычная ссылка на чужой сайт", "index.html", "</body>", '<a href="https://example.org/">x</a></body>'],
  ["чужой адрес в HTML-комментарии", "index.html", "</body>", '<!-- <img src="https://evil.example/p.png"> --></body>'],
  ["комментарий в .htaccess про CSP", ".htaccess", null, "\n# Content-Security-Policy задана выше\n"],
];

function withCopy(file, find, replacement, run) {
  const copy = mkdtempSync(join(tmpdir(), "ext-"));
  try {
    cpSync(ROOT, copy, { recursive: true, filter: (src) => !/[\\/](\.git|node_modules|images)$/.test(src) });
    const text = read(copy, file);
    if (find !== null && !text.includes(find)) return null;
    writeFileSync(join(copy, file), find === null ? text + replacement : text.replace(find, () => replacement));
    return run(check(copy));
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

let failed = 0;
let total = 0;
const report = (ok, title, details = []) => {
  total += 1;
  if (!ok) failed += 1;
  console.log(`[${ok ? "OK  " : "FAIL"}] ${title}`);
  if (!ok) for (const line of details) console.log(`       ${line}`);
};

if (process.argv.includes("--selftest")) {
  for (const [title, file, find, replacement, id] of BREAKAGES) {
    const red = withCopy(file, find, replacement, (r) => r.some((c) => c.id === id && c.bad.length > 0));
    report(red === true, `поломка поймана: ${title}`, [red === null ? "не найдено место для поломки" : "тест остался зелёным"]);
  }
  for (const [title, file, find, replacement] of ALLOWED) {
    const green = withCopy(file, find, replacement, (r) => r.every((c) => c.bad.length === 0));
    report(green === true, `не краснеет зря: ${title}`);
  }
} else {
  for (const { title, bad } of check(ROOT)) report(bad.length === 0, title, bad);
}

console.log(`\nИТОГ: провалов ${failed} из ${total}`);
process.exit(failed ? 1 : 0);
