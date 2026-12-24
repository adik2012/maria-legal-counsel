#!/usr/bin/env node
// Поведение script.js в имитации страницы: настоящий код, настоящие обработчики, без зависимостей.
// Не проверяет верстку и настоящий браузер.
//   node scripts/test_client.mjs              проверки
//   node scripts/test_client.mjs --selftest   каждая намеренная поломка обязана красить свою проверку
//   node scripts/test_client.mjs --break=имя  прогон с одной поломкой
import fs from "node:fs";
import { calcCase4Price } from "../js/domain/case4-pricing.js";
import { calcDueDate, deadlines } from "../js/domain/case4-deadlines.js";
import { esc } from "../js/ui/esc.js";

const CONFIG = JSON.parse(fs.readFileSync("data/app.json", "utf8"));
const SOURCE = fs.readFileSync("script.js", "utf8").replaceAll("\r\n", "\n");

class Element {
  constructor(name = "") {
    this.name = name;
    this.attributes = new Map();
    this.dataset = {};
    this.listeners = {};
    this.children = new Map();
    this.childNodes = [];
    this.value = "";
    this.textContent = "";
    this.innerHTML = "";
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.resets = 0;
    const names = new Set();
    this.classList = {
      add: (value) => names.add(value),
      remove: (value) => names.delete(value),
      contains: (value) => names.has(value),
      toggle: (value, force = !names.has(value)) => { if (force) names.add(value); else names.delete(value); return force; }
    };
  }
  addEventListener(type, handler) { (this.listeners[type] ??= []).push(handler); }
  dispatch(type, extra = {}) {
    const event = { type, target: this, currentTarget: this, preventDefault() {}, ...extra };
    for (const handler of this.listeners[type] ?? []) handler(event);
  }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.get(key) ?? null; }
  hasAttribute(key) { return this.attributes.has(key); }
  querySelector(selector) {
    if (!this.children.has(selector)) this.children.set(selector, new Element(selector));
    return this.children.get(selector);
  }
  querySelectorAll() { return []; }
  get parentElement() { return (this.parent ??= new Element("parent")); }
  append() {}
  replaceChildren() {}
  cloneNode() { return new Element(); }
  focus() {}
  scrollIntoView() {}
  closest() { return null; }
  matches(selector) { return selector.includes(`name="${this.inputName}"`); }
  showModal() { this.open = true; }
  close() { this.open = false; }
}

async function makePage(source, { config = CONFIG, configStatus = 200, stored = null } = {}) {
  const document = new Element("document");
  const byId = (selector) => document.querySelector(selector);
  const radio = (name, value) => {
    const element = byId(`input[name="${name}"][value="${value}"]`);
    element.inputName = name;
    element.name = name;
    element.value = value;
    return element;
  };
  const turnkey = radio("workFormat", "turnkey_irkutsk");
  document.children.set("[data-local-format] input", turnkey);
  byId("[data-local-format]").children.set("input", turnkey);
  const geo = ["irkutsk", "russia"].map((mode) => {
    const button = byId(`[data-geo="${mode}"]`);
    button.dataset.geo = mode;
    button.setAttribute("aria-pressed", mode === "irkutsk");
    return button;
  });
  const lists = { "[data-geo]": geo, ".reveal": [byId(".reveal")], "[data-policy-open]": [byId("[data-policy-open]")] };
  document.querySelectorAll = (selector) => lists[selector] ?? [];
  document.createElement = () => new Element();
  document.createTextNode = () => new Element();
  document.createDocumentFragment = () => new Element();
  byId("#deadline-type").value = "order";
  byId("#submit-button").disabled = true;
  const form = byId("#request-form");
  form.reset = () => {
    form.resets += 1;
    for (const id of ["#client-name", "#client-phone", "#client-message"]) byId(id).value = "";
    byId("#demo-acknowledgement").checked = false;
  };

  const storage = new Map(stored === null ? [] : [["mariaCalculator", stored]]);
  const writes = [];
  const localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => { writes.push([key, value]); storage.set(key, value); }
  };
  const requests = [];
  const fetch = async (url) => {
    requests.push(String(url));
    return { ok: configStatus === 200, status: configStatus, json: async () => structuredClone(config) };
  };
  const window = { setTimeout: (run) => run(), setInterval: () => 0, scrollTo() {}, location: { pathname: "/", search: "" } };
  class IntersectionObserver { observe() {} unobserve() {} }
  const quiet = { log() {}, warn() {}, error() {} };

  const body = source.replace(/^import .*$/gm, "").replaceAll("import.meta.url", "\"https://case4.example.test/script.js\"");
  const run = new Function("calcCase4Price", "esc", "calcDueDate", "deadlines", "document", "window", "history", "localStorage", "fetch", "IntersectionObserver", "Node", "console", body);
  run(calcCase4Price, esc, calcDueDate, deadlines, document, window, { replaceState() {} }, localStorage, fetch, IntersectionObserver, { ELEMENT_NODE: 1 }, quiet);
  document.dispatch("DOMContentLoaded");
  await new Promise((resolve) => setImmediate(resolve));

  const choose = (name, value) => { const input = radio(name, value); input.checked = true; document.dispatch("change", { target: input }); };
  const acknowledge = () => { const box = byId("#demo-acknowledgement"); box.checked = true; box.dispatch("change"); };
  const fill = () => {
    byId("#client-name").value = "Проверка Имени";
    byId("#client-phone").value = "+7 (999) 123-45-67";
    byId("#client-message").value = "личные обстоятельства";
  };
  return { document, byId, form, writes, requests, turnkey, choose, acknowledge, fill, geo };
}

const CHECKS = {
  "форма: после проверки очищается и ничего не отправляет": async (source) => {
    const page = await makePage(source);
    page.fill(); page.acknowledge(); page.form.dispatch("submit");
    return page.form.resets === 1 && page.requests.length === 1
      && page.byId("#form-status").textContent.startsWith("Заявка не создана");
  },
  "форма: без подтверждения данные не стираются": async (source) => {
    const page = await makePage(source);
    page.fill(); page.form.dispatch("submit");
    return page.form.resets === 0 && page.byId("#client-name").value !== "" && page.byId("#form-error").hidden === false;
  },
  "форма: ловушка для ботов молча останавливает": async (source) => {
    const page = await makePage(source);
    page.fill(); page.acknowledge();
    page.form.querySelector(".honeypot").value = "bot";
    page.form.dispatch("submit");
    return page.form.resets === 0 && page.byId("#form-status").textContent === "";
  },
  "хранилище: только четыре настройки, без данных человека": async (source) => {
    const page = await makePage(source);
    page.fill(); page.choose("urgency", "urgent"); page.acknowledge(); page.form.dispatch("submit");
    return page.writes.length > 0 && page.writes.every(([key, value]) => key === "mariaCalculator"
      && Object.keys(JSON.parse(value)).sort().join() === "disputeCategory,docType,urgency,workFormat");
  },
  "география: вся РФ снимает формат в Иркутске": async (source) => {
    const page = await makePage(source);
    page.choose("workFormat", "turnkey_irkutsk");
    page.geo[1].dispatch("click");
    page.choose("workFormat", "turnkey_irkutsk");
    return page.turnkey.disabled === true && JSON.parse(page.writes.at(-1)[1]).workFormat === "doc_only";
  },
  "сбой конфигурации: меню и политика работают, форма выключена": async (source) => {
    const page = await makePage(source, { configStatus: 404 });
    const toggle = page.byId(".menu-toggle");
    toggle.dispatch("click");
    const opened = toggle.getAttribute("aria-expanded") === "true";
    page.document.dispatch("keydown", { key: "Escape" });
    page.byId("[data-policy-open]").dispatch("click");
    return opened && toggle.getAttribute("aria-expanded") === "false"
      && page.byId("#policy-dialog").open === true && page.byId("#submit-button").disabled === true;
  },
  "режим не demo: форма остается выключенной": async (source) => {
    const page = await makePage(source, { config: { ...CONFIG, mode: "live" } });
    page.acknowledge();
    return page.byId("#submit-button").disabled === true;
  },
  "испорченное хранилище не ломает страницу": async (source) => {
    const page = await makePage(source, { stored: "{\"docType\":[\"claim\"]}" });
    return page.byId("#total-price").textContent !== "" && page.byId("#header-clock").textContent !== "";
  },
  "срок: дата из будущего объясняется, а не считается": async (source) => {
    const page = await makePage(source);
    page.byId("#received-date").value = "2999-01-01";
    page.byId("#received-date").dispatch("change");
    return page.byId("#deadline-result").innerHTML.includes("еще не наступила");
  }
};

// имя поломки: [что заменить, на что, какая проверка обязана покраснеть]
const BREAKS = {
  "no-reset": ["    form.reset();\n", "", "форма: после проверки очищается и ничего не отправляет"],
  "send": ["    form.reset();\n", "    fetch(\"./send.php\");\n    form.reset();\n", "форма: после проверки очищается и ничего не отправляет"],
  "no-ack": ["if (!$(\"#demo-acknowledgement\").checked) {", "if (false) {", "форма: без подтверждения данные не стираются"],
  "no-honeypot": ["if (honeypot.value.trim() !== \"\") {", "if (false) {", "форма: ловушка для ботов молча останавливает"],
  "pii-storage": ["JSON.stringify(state)", "JSON.stringify({ ...state, name: $(\"#client-name\").value })", "хранилище: только четыре настройки, без данных человека"],
  "geo": ["    localInput.disabled = mode !== \"irkutsk\";\n", "", "география: вся РФ снимает формат в Иркутске"],
  "menu": ["    initMenu();\n", "", "сбой конфигурации: меню и политика работают, форма выключена"],
  "live": ["appConfig.mode !== \"demo\"", "false", "режим не demo: форма остается выключенной"],
  "tamper": ["typeof saved[key] === \"string\" && ", "", "испорченное хранилище не ломает страницу"],
  "future": ["today.toISOString().slice(0, 10));", "\"9999-12-31\");", "срок: дата из будущего объясняется, а не считается"]
};

const mutate = (name) => {
  const [from, to] = BREAKS[name];
  if (SOURCE.split(from).length !== 2) throw new Error(`поломка ${name}: ключ не найден ровно один раз`);
  return SOURCE.replace(from, () => to);
};
const passes = async (name, source) => { try { return await CHECKS[name](source); } catch { return false; } };

// Сбой внутри init() не должен ронять прогон: проверка сама увидит пустую страницу.
process.on("unhandledRejection", () => {});

let failures = 0;
const report = (ok, label) => { if (!ok) failures++; console.log(`${ok ? "[OK  ]" : "[FAIL]"} ${label}`); };
const argument = process.argv[2] ?? "";

if (argument === "--selftest") {
  for (const [name, [, , check]] of Object.entries(BREAKS)) {
    report(!(await passes(check, mutate(name))), `поломка ${name} замечена: ${check}`);
  }
  console.log(`\nИТОГ: провалов ${failures} из ${Object.keys(BREAKS).length}`);
} else {
  const broken = argument.startsWith("--break=") ? argument.slice(8) : "";
  if (argument && !BREAKS[broken]) { console.error(`Неизвестный параметр: ${argument}`); process.exit(2); }
  const source = broken ? mutate(broken) : SOURCE;
  for (const name of Object.keys(CHECKS)) report(await passes(name, source), name);
  console.log(`\nИТОГ: провалов ${failures} из ${Object.keys(CHECKS).length}`);
}
process.exitCode = failures ? 1 : 0;
