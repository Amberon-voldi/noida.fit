/**
 * Finds a date of birth in the text read off a photo ID (Aadhaar, PAN, driving licence, passport, voter ID). Pure
 * text work, safe for client and server; the reading itself happens in the browser. OCR text is noisy, so this
 * leans on labels ("DOB", "Date of Birth", "Year of Birth") first, then on the earliest plausible date.
 */
export type IdBirth = { dob: string; year: number } | { dob?: undefined; year: number };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MIN_YEAR = 1920, MAX_YEAR = 2020;

/** Letters OCR often reads in place of digits, only inside something already shaped like a date. */
const digits = (value: string) => value.replace(/[oO]/g, "0").replace(/[lI|!]/g, "1").replace(/[sS]/g, "5").replace(/[bB]/g, "8");

function iso(year: number, month: number, day: number): string | null {
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const value = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

/** Every date in this text, in reading order, as YYYY-MM-DD. Indian IDs write day first. */
function datesIn(text: string): string[] {
  const found: { at: number; value: string }[] = [];
  const numeric = /([0-9oOlIsSbB|!]{1,2})\s?[/.\-]\s?([0-9oOlIsSbB|!]{1,2})\s?[/.\-]\s?([0-9oOlIsSbB|!]{4})/g;
  for (const match of text.matchAll(numeric)) {
    const [day, month, year] = [match[1], match[2], match[3]].map(part => Number(digits(part)));
    const value = iso(year, month, day);
    if (value) found.push({ at: match.index!, value });
  }
  const named = /(\d{1,2})\s*[- ]?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*[- ,]?\s*(\d{4})/gi;
  for (const match of text.matchAll(named)) {
    const value = iso(Number(match[3]), MONTHS.indexOf(match[2].toLowerCase()) + 1, Number(match[1]));
    if (value) found.push({ at: match.index!, value });
  }
  return found.sort((a, b) => a.at - b.at).map(item => item.value);
}

const BIRTH_LABEL = /(d\s*\.?\s*o\s*\.?\s*b|date\s*of\s*birth|birth\s*date|जन्म\s*तिथि|जन्म\s*तारीख)/i;
const YEAR_LABEL = /(year\s*of\s*birth|y\s*o\s*b|जन्म\s*वर्ष)\D{0,12}([0-9oOlIsSbB]{4})/i;

export function findBirthDate(text: string): IdBirth | null {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  // A date on a line that says it is the birth date, or on the line just after the label.
  for (let index = 0; index < lines.length; index++) {
    if (!BIRTH_LABEL.test(lines[index])) continue;
    const near = datesIn(`${lines[index]}\n${lines[index + 1] ?? ""}`);
    if (near.length) return { dob: near[0], year: Number(near[0].slice(0, 4)) };
  }
  const yearOnly = text.match(YEAR_LABEL);
  if (yearOnly) {
    const year = Number(digits(yearOnly[2]));
    if (year >= MIN_YEAR && year <= MAX_YEAR) return { year };
  }
  // No label read: issue and expiry dates come later than a birth date, so the earliest is the likeliest.
  const all = datesIn(text).sort();
  return all.length ? { dob: all[0], year: Number(all[0].slice(0, 4)) } : null;
}

/** "12 Mar 1972". */
export function formatBirthDate(dob: string): string {
  const [year, month, day] = dob.split("-").map(Number);
  return `${day} ${MONTHS[month - 1][0].toUpperCase()}${MONTHS[month - 1].slice(1)} ${year}`;
}
