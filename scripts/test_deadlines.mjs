#!/usr/bin/env node
import { calcDueDate, countWorkingDays } from "../js/domain/case4-deadlines.js";

const TODAY = "2028-01-10";
// [что проверяем, вид акта, дата получения, ожидаемый последний день или код отказа]
const CASES = [
  ["приказ ГПК: 10 рабочих дней", "order", "2026-12-19", "2027-01-12"],
  ["частная жалоба ГПК: 15 рабочих дней", "private", "2026-12-01", "2026-12-22"],
  ["пристав КАС: 10 рабочих дней", "bailiff", "2026-12-11", "2026-12-25"],
  ["приказ АПК: 31.12 нерабочий", "apk_days", "2026-12-19", "2027-01-12"],
  ["определение АПК: месяц, не 10 дней", "apk_ruling", "2026-12-01", "2027-01-11"],
  ["КоАП: календарные дни", "koap", "2026-12-19", "2026-12-29"],
  ["КоАП: конец на 31.12 переносится", "koap", "2026-12-21", "2027-01-11"],
  ["перенос 9 марта 2026", "koap", "2026-02-27", "2026-03-10"],
  ["перенос 11 мая 2026", "koap", "2026-05-01", "2026-05-12"],
  ["апелляция: месяц", "appeal", "2026-11-30", "2026-12-30"],
  ["рабочая суббота 20.02.2027", "apk_days", "2027-02-08", "2027-02-20"],
  ["расчет уходит в 2028 год", "order", "2027-12-24", "NO_CALENDAR"],
  ["дата из будущего", "order", "2030-01-01", "FUTURE_DATE"],
  ["год без календаря", "order", "2019-03-01", "NO_CALENDAR"]
];

let failures = 0;
for (const [label, type, received, expected] of CASES) {
  let actual;
  try {
    const result = calcDueDate(type, received, TODAY);
    actual = result.error ?? result.due;
  } catch (error) {
    actual = `исключение: ${error.message}`;
  }
  const ok = actual === expected;
  if (!ok) failures++;
  console.log(`${ok ? "[OK  ]" : "[FAIL]"} ${label}: получено ${actual}, ожидалось ${expected}`);
}
for (const year of [2026, 2027]) {
  const days = countWorkingDays(year);
  if (days !== 247) failures++;
  console.log(`${days === 247 ? "[OK  ]" : "[FAIL]"} рабочих дней в ${year}: ${days}, по производственному календарю 247`);
}
console.log(`\nИТОГ: провалов ${failures} из ${CASES.length + 2}`);
process.exit(failures ? 1 : 0);
