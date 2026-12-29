"use client";

import { LoaderCircle } from "lucide-react";
import { findBirthDate, formatBirthDate, type IdBirth } from "@/lib/tournament/id-reader";
import { ageOn, leadProblem, TOURNAMENT, type Category, type LeadSoFar } from "@/lib/tournament/winter-rally";

export type IdScan = { state: "reading" } | { state: "done"; birth: IdBirth | null } | { state: "failed" };

/** Reads the date of birth off the photo in this browser: the ID goes nowhere else for this. The files load from noida.fit, only now. */
export async function scanId(image: Blob): Promise<IdBirth | null> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, { workerPath: "/ocr/worker.min.js", corePath: "/ocr", langPath: "/ocr", gzip: true, workerBlobURL: false });
  try { return findBirthDate((await worker.recognize(image, { rotateAuto: true })).data.text); } finally { await worker.terminate(); }
}

const SATURDAY = TOURNAMENT.days[1];
const dayOf = (category: Category) => TOURNAMENT.days[category.day];

/**
 * Under the ID photo: the date of birth read off it, the player's age on the day, and whether the categories they
 * picked fit. A guide only: photos can be misread, and the venue checks every original ID.
 */
export function IdCheck({ scan, typedDob, known, chosen, onUseDob }: {
  scan: IdScan | null;
  typedDob: string;
  known: LeadSoFar;
  chosen: Category[];
  onUseDob: (dob: string) => void;
}) {
  if (!scan) return null;
  if (scan.state === "reading") return <p className="wr-idcheck" role="status"><LoaderCircle className="wr-spin" size={18} aria-hidden="true" /> Reading the date of birth on your ID…</p>;
  if (scan.state === "failed" || !scan.birth) return <p className="wr-idcheck" data-tone="warn" role="status">We couldn’t read a date of birth on this photo. Try a sharp, well-lit photo of the side that shows it, or carry on: the venue checks every original ID.</p>;

  const { birth } = scan;
  if (!birth.dob) {
    // Only a year: the player is one of two ages on the day.
    const low = Number(SATURDAY.slice(0, 4)) - birth.year - 1, high = low + 1;
    const unsure = chosen.filter(category => category.minAge && category.minAge > low && category.minAge <= high);
    const out = chosen.filter(category => category.minAge && category.minAge > high);
    return <div className="wr-idcheck" data-tone={out.length ? "bad" : "ok"} role="status">
      <p>Your ID shows year of birth <strong>{birth.year}</strong>, so you’re {low} or {high} on Saturday 9 January.</p>
      {out.length > 0 && <p><strong>Not eligible:</strong> {out.map(category => `${category.group} ${category.name}`).join(", ")}.</p>}
      {unsure.length > 0 && <p>{unsure.map(category => `${category.group} ${category.name}`).join(", ")}: depends on your birthday, which this ID doesn’t show. The venue checks it.</p>}
    </div>;
  }

  const dob = birth.dob;
  const asRead = { ...known, dob };
  const out = chosen.map(category => ({ category, problem: leadProblem(category, asRead) })).filter(item => item.problem);
  const differs = Boolean(typedDob) && typedDob !== dob;
  return <div className="wr-idcheck" data-tone={out.length ? "bad" : differs ? "warn" : "ok"} role="status">
    <p>Your ID shows date of birth <strong>{formatBirthDate(dob)}</strong>: you’re <strong>{ageOn(dob, SATURDAY)}</strong> on Saturday 9 January.</p>
    {!typedDob && <p><button type="button" className="wr-link" onClick={() => onUseDob(dob)}>Use this date of birth</button></p>}
    {differs && <p>That isn’t the date of birth you entered ({formatBirthDate(typedDob)}). <button type="button" className="wr-link" onClick={() => onUseDob(dob)}>Use the ID’s date</button>, or check the photo: the venue goes by the original ID.</p>}
    {out.length > 0
      ? <><p><strong>By this ID you’re not eligible for:</strong></p><ul>{out.map(({ category, problem }) => <li key={category.id}>{category.group} {category.name}: {problem}{category.minAge ? ` (you’re ${ageOn(dob, dayOf(category))} on the day)` : ""}</li>)}</ul><p>Remove {out.length === 1 ? "it" : "them"} above, or pick a category that fits.</p></>
      : chosen.length > 0 ? <p>By this ID you’re eligible for {chosen.length === 1 ? "the category" : `all ${chosen.length} categories`} you picked.</p> : null}
  </div>;
}
