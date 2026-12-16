// Turns a Sheets API grid cell into the value stored in SQLite.
const DAY = 86400000;
const DATE_COLUMN = /date|_at$|^at$|timestamp|expiry|_until$|_term$/;
const pad = n => String(n).padStart(2, "0");

/** Sheets serial number (days since 1899-12-30, spreadsheet local time) to ISO text. */
function fromSerial(n, type) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n * 86400) * 1000);
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  if (type === "TIME") return time.slice(0, 5);
  const date = d.toISOString().slice(0, 10);
  return type === "DATE" || n % 1 === 0 ? date : `${date} ${time}`;
}

/** Dates typed as text: d/m/yyyy (Australian) or yyyy/m/d. Anything else is returned unchanged. */
function textDate(s) {
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(.*)$/), y, mo, d, rest;
  if (m) [, d, mo, y, rest] = m;
  else if ((m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})(.*)$/))) [, y, mo, d, rest] = m;
  else return s;
  if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31) return s;
  return `${y}-${pad(mo)}-${pad(d)}${rest}`;
}

function convert(cell, column, type) {
  const v = cell && cell.effectiveValue;
  if (!v || v.errorValue) return null;
  const numeric = type === "INTEGER" || type === "REAL";

  if ("boolValue" in v) return numeric ? Number(v.boolValue) : String(v.boolValue).toUpperCase();

  if ("numberValue" in v) {
    const format = cell.effectiveFormat?.numberFormat?.type;
    if (["DATE", "DATE_TIME", "TIME"].includes(format)) return fromSerial(v.numberValue, format);
    if (numeric) return v.numberValue;
    const shown = cell.formattedValue ?? String(v.numberValue);
    // Sheets shows keys such as 24231200 as 2.42E+07.
    return /e\+/i.test(shown) ? String(v.numberValue) : shown;
  }

  const s = String(v.stringValue ?? "").trim();
  if (s === "") return null;
  if (numeric && /^(true|false)$/i.test(s)) return Number(s.toLowerCase() === "true");
  return DATE_COLUMN.test(column) ? textDate(s) : s;
}

module.exports = { convert, fromSerial, textDate, DATE_COLUMN };
