// Расчет процессуальных сроков. Без DOM и сети.
// Календарь: 2026 (постановление № 1466 от 24.09.2025), 2027 (№ 1187 от 17.09.2026).
// Для других лет расчета нет: лучше отказ, чем неверная дата. Добавляя год, дополните тест.
const HOLIDAYS = {
  2026: ["01-01", "01-02", "01-05", "01-06", "01-07", "01-08", "01-09", "02-23", "03-09", "05-01", "05-11", "06-12", "11-04", "12-31"],
  2027: ["01-01", "01-04", "01-05", "01-06", "01-07", "01-08", "02-22", "02-23", "03-08", "05-03", "05-10", "06-14", "11-04", "11-05", "12-31"]
};
const WORKING_WEEKENDS = ["2027-02-20"];
const DAY_MS = 86400000;

const SERVED = "Дата вручения документа";
const RULED = "Дата вынесения определения";

export const deadlines = {
  order: { workingDays: 10, title: "Судебный приказ", docType: "order_cancel", category: "debt_contract", statute: "ст. 128 ГПК РФ", dateLabel: SERVED, countRule: " Считаются только рабочие дни (ч. 3 ст. 107 ГПК РФ).", shiftRule: "ч. 2 ст. 108 ГПК РФ" },
  koap: { days: 10, title: "Постановление по КоАП РФ", docType: "koap_kas", category: "auto_fssp", statute: "ст. 30.3 КоАП РФ", dateLabel: SERVED, countRule: " Считаются календарные дни (ст. 4.8 КоАП РФ).", shiftRule: "ч. 3.1 ст. 4.8 КоАП РФ" },
  bailiff: { workingDays: 10, title: "Действие или постановление пристава", docType: "koap_kas", category: "auto_fssp", statute: "ст. 219 КАС РФ", dateLabel: "Дата, когда вы узнали о действии или постановлении", countRule: " Считаются только рабочие дни (ч. 2 ст. 92 КАС РФ).", shiftRule: "ч. 2 ст. 93 КАС РФ" },
  appeal: { months: 1, title: "Решение суда первой инстанции", docType: "appeal", category: "debt_contract", statute: "ст. 321 ГПК РФ / ст. 259 АПК РФ", dateLabel: "Дата решения в окончательной форме", countRule: "", shiftRule: "ч. 2 ст. 108 ГПК РФ, ч. 4 ст. 114 АПК РФ" },
  private: { workingDays: 15, title: "Определение суда", docType: "appeal", category: "debt_contract", statute: "ст. 332 ГПК РФ", dateLabel: RULED, countRule: " Считаются только рабочие дни (ч. 3 ст. 107 ГПК РФ).", shiftRule: "ч. 2 ст. 108 ГПК РФ" },
  apk_days: { workingDays: 10, title: "Судебный приказ арбитражного суда", docType: "order_cancel", category: "arbitration", statute: "ч. 3 ст. 229.5 АПК РФ", dateLabel: SERVED, countRule: " Считаются только рабочие дни (ч. 3 ст. 113 АПК РФ).", shiftRule: "ч. 4 ст. 114 АПК РФ" },
  apk_ruling: { months: 1, title: "Определение арбитражного суда", docType: "appeal", category: "arbitration", statute: "ч. 3 ст. 188 АПК РФ", dateLabel: RULED, countRule: "", shiftRule: "ч. 4 ст. 114 АПК РФ" }
};

class NoCalendar extends Error {}

const toIso = (date) => date.toISOString().slice(0, 10);
const nextDay = (date) => new Date(date.getTime() + DAY_MS);

function isNonWorkingDay(date) {
  const iso = toIso(date);
  const holidays = HOLIDAYS[date.getUTCFullYear()];
  if (!holidays) throw new NoCalendar(iso);
  if (WORKING_WEEKENDS.includes(iso)) return false;
  const weekday = date.getUTCDay();
  return weekday === 0 || weekday === 6 || holidays.includes(iso.slice(5));
}

export function countWorkingDays(year) {
  let count = 0;
  for (let date = new Date(Date.UTC(year, 0, 1)); date.getUTCFullYear() === year; date = nextDay(date)) {
    if (!isNonWorkingDay(date)) count += 1;
  }
  return count;
}

function addCalendarMonth(date) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)));
}

export function calcDueDate(typeKey, receivedIso, todayIso) {
  const type = deadlines[typeKey];
  if (!type) throw new RangeError(`unknown deadline type: ${typeKey}`);
  if (receivedIso > todayIso) return { error: "FUTURE_DATE" };
  const [year, month, day] = receivedIso.split("-").map(Number);
  if (!HOLIDAYS[year]) return { error: "NO_CALENDAR" };
  let due = new Date(Date.UTC(year, month - 1, day));
  let shifted = false;
  try {
    if (type.workingDays) {
      let counted = 0;
      while (counted < type.workingDays) {
        due = nextDay(due);
        if (!isNonWorkingDay(due)) counted += 1;
      }
    } else {
      due = type.months ? addCalendarMonth(due) : new Date(due.getTime() + type.days * DAY_MS);
      while (isNonWorkingDay(due)) {
        due = nextDay(due);
        shifted = true;
      }
    }
  } catch (error) {
    if (error instanceof NoCalendar) return { error: "NO_CALENDAR" };
    throw error;
  }
  return { due: toIso(due), shifted };
}
