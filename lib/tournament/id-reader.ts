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

/** Words on IDs that are never part of a person's name. */
const NOT_NAME = new Set(("government of india republic income tax department permanent account number card aadhaar unique identification authority " +
  "driving licence license union election commission elector identity voter passport male female transgender dob date birth year issue valid till " +
  "father husband mother son daughter wife address signature holder name nationality indian place sex gender enrolment vid download help mera pehchaan " +
  "transport form motor vehicle state govt dl no type").split(" "));
const titleCase = (value: string) => value.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (_, before: string, letter: string) => before + letter.toUpperCase());

/** The line as a name, or null: two to five words of letters, no ID wording. */
function asName(line: string): string | null {
  const cleaned = line.replace(/[^A-Za-z.' \-]/g, " ").replace(/\s+/g, " ").trim().replace(/^[.' -]+|[.' -]+$/g, "");
  const words = cleaned.split(" ").filter(Boolean);
  if (words.length < 2 || words.length > 5 || cleaned.replace(/[^A-Za-z]/g, "").length < 4) return null;
  // OCR noise: single letters are fine as initials, but not a line made mostly of them.
  if (words.filter(word => word.replace(/\./g, "").length === 1).length > words.length / 2) return null;
  if (words.some(word => NOT_NAME.has(word.toLowerCase().replace(/[.']/g, "")))) return null;
  // Specks at a card's edge read as one- or two-letter "words" at the ends ("O Ambuj Pandey La Eo"). Drop them while
  // two real words remain.
  const long = (word: string) => word.replace(/[^A-Za-z]/g, "").length >= 3;
  while (words.length > 2 && !long(words[0]) && words.filter(long).length >= 2) words.shift();
  while (words.length > 2 && !long(words[words.length - 1]) && words.filter(long).length >= 2) words.pop();
  return titleCase(words.join(" "));
}

// "Name", and how OCR misreads it on its own line ("Nama", "Narne", "Nane").
const NAME_LABEL = /^(?:full\s+)?(?:name|nam[ae]|narne|nane)\s*[:.\-]?\s*(.*)$/i;
const OTHER_NAME_LABEL = /(father|husband|mother|guardian|s\/o|d\/o|w\/o|c\/o)/i;

/**
 * The holder's name on an ID, in Title Case, or null. A "Name" label first (PAN, driving licence, voter ID, passport:
 * the name on its line or the next), skipping a father's or husband's name; else the line just above the date of
 * birth (Aadhaar); else the first line under the PAN heading.
 */
export function findName(text: string): string | null {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (OTHER_NAME_LABEL.test(line)) continue;
    const label = line.match(NAME_LABEL) ?? line.match(/(?:^|\/\s*)(?:elector'?s\s+)?name\s*[:.\-]\s*(.+)$/i);
    if (!label) continue;
    const name = asName(label[1] ?? "") ?? (label[1]?.trim() ? null : asName(lines[index + 1] ?? ""));
    if (name) return name;
  }
  // Above the date of birth, the nearest name that isn't under a father's or husband's label (PAN puts the father there).
  for (let index = 1; index < lines.length; index++) {
    if (!BIRTH_LABEL.test(lines[index]) && !YEAR_LABEL.test(lines[index])) continue;
    for (let above = index - 1; above >= Math.max(0, index - 5); above--) {
      if (OTHER_NAME_LABEL.test(lines[above]) || OTHER_NAME_LABEL.test(lines[above - 1] ?? "")) continue;
      const name = asName(lines[above]);
      if (name) return name;
    }
  }
  const heading = lines.findIndex(line => /income\s*tax|govt\.?\s*of\s*india|government\s*of\s*india/i.test(line));
  for (const line of heading >= 0 ? lines.slice(heading + 1, heading + 3) : []) { const name = asName(line); if (name) return name; }
  return null;
}

/** Names that are the same person: case, spaces, dots and word order aside. */
export function sameName(a: string, b: string): boolean {
  const words = (value: string) => value.toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter(Boolean).sort().join(" ");
  return words(a) === words(b);
}
