import assert from "node:assert/strict";
import test from "node:test";
import { findBirthDate, formatBirthDate } from "../lib/tournament/id-reader";

test("reads the date of birth off common Indian IDs", () => {
  const cases: Array<[string, string]> = [
    ["GOVERNMENT OF INDIA\nAsha Kumari\nजन्म तिथि/DOB: 01/05/1970\nFemale / महिला\n1234 5678 9012", "1970-05-01"],
    ["INCOME TAX DEPARTMENT\nASHA KUMARI\nRAJESH KUMAR\nDate of Birth\n14/08/1962\nABCDE1234F", "1962-08-14"],
    ["DRIVING LICENCE\nIssue Date: 22-03-2015\nValid Till: 21-03-2035\nDOB 05-11-1981\nName: Ravi K", "1981-11-05"],
    ["REPUBLIC OF INDIA\nDate of Birth\n03 JAN 1958\nDate of Issue 10 FEB 2019", "1958-01-03"],
    // OCR noise: O for 0 and l for 1.
    ["DOB: O1/lO/1975", "1975-10-01"],
  ];
  for (const [text, dob] of cases) assert.deepEqual(findBirthDate(text), { dob, year: Number(dob.slice(0, 4)) }, text.split("\n")[0]);
});

test("an Aadhaar with only a year of birth gives the year", () => {
  assert.deepEqual(findBirthDate("Asha Kumari\nYear of Birth : 1970\nFemale"), { year: 1970 });
});

test("without a label the earliest plausible date wins; none at all is null", () => {
  assert.deepEqual(findBirthDate("Issued 12/06/2018\n04/09/1966\nExpires 11/06/2028"), { dob: "1966-09-04", year: 1966 });
  assert.equal(findBirthDate("no dates here, 31/02/1970 is not a date, 1234 5678 9012"), null);
  assert.equal(findBirthDate(""), null);
});

test("formats for people", () => assert.equal(formatBirthDate("1970-05-01"), "1 May 1970"));

test("reads the holder's name, not a father's or the card's wording", async () => {
  const { findName, sameName } = await import("../lib/tournament/id-reader");
  const cases: Array<[string, string | null]> = [
    ["GOVERNMENT OF INDIA\nAsha Kumari\nजन्म तिथि/DOB: 01/05/1970\nFemale / महिला\n1234 5678 9012", "Asha Kumari"],
    ["INCOME TAX DEPARTMENT\nName\nMEERA SHAH\nFather's Name\nRAJESH SHAH\nDate of Birth\n23/05/1966", "Meera Shah"],
    ["INCOME TAX DEPARTMENT GOVT. OF INDIA\nASHA KUMARI\nRAJESH KUMAR\n14/08/1962\nABCDE1234F", "Asha Kumari"],
    ["DRIVING LICENCE\nName: ANIL VERMA\nS/O : RAM VERMA\nDOB : 09-01-1977", "Anil Verma"],
    ["ELECTION COMMISSION OF INDIA\nElector's Name : Ravi Kumar Singh\nFather's Name : Mohan Singh", "Ravi Kumar Singh"],
    ["Ravi Kumar\nYear of Birth : 1972\nMale", "Ravi Kumar"],
    // The "Name" label misread, or not read at all: never the father's name under its own label.
    ["INCOME TAX DEPARTMENT\nNama\nMEERA SHAH\nFather's Name\nRAJESH SHAH\nDate of Birth\n23/05/1966", "Meera Shah"],
    ["INCOME TAX DEPARTMENT\nMEERA SHAH\nFathers Nme\nRAJESH SHAH\nDate of Birth\n23/05/1966", "Meera Shah"],
    ["GOVERNMENT OF INDIA\nO Ambuj Pandey La Eo\nDOB: 12/03/1985", "Ambuj Pandey"],
    ["noise ~~ 12\n= o\nsi R", null],
  ];
  for (const [text, name] of cases) assert.equal(findName(text), name, text.split("\n")[0]);
  assert.ok(sameName("ASHA  KUMARI", "Kumari, Asha"));
  assert.ok(!sameName("Asha Kumari", "Asha Kapoor"));
});
