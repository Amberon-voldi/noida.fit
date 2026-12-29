"use client";

import { LoaderCircle } from "lucide-react";
import { findBirthDate, formatBirthDate, type IdBirth } from "@/lib/tournament/id-reader";
import { ageOn, leadProblem, TOURNAMENT, type Category, type LeadSoFar } from "@/lib/tournament/winter-rally";

export type IdScan = { state: "reading" } | { state: "done"; birth: IdBirth | null } | { state: "failed" };

/**
 * A photo ready to read: turned by `turn` degrees, grey, contrast stretched (dim and washed-out photos), and
 * about 2000px on its long side, since small text reads badly.
 */
async function prepare(image: Blob, turn: number): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(image);
  const scale = Math.min(2.5, 2000 / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
  const sideways = turn % 180 !== 0;
  const canvas = document.createElement("canvas");
  canvas.width = sideways ? height : width; canvas.height = sideways ? width : height;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  g.translate(canvas.width / 2, canvas.height / 2); g.rotate(turn * Math.PI / 180);
  g.drawImage(bitmap, -width / 2, -height / 2, width, height);
  bitmap.close();
  const pixels = g.getImageData(0, 0, canvas.width, canvas.height), data = pixels.data;
  const grey = new Uint8Array(data.length / 4), counts = new Uint32Array(256);
  for (let i = 0; i < grey.length; i++) { const v = (data[i * 4] * 299 + data[i * 4 + 1] * 587 + data[i * 4 + 2] * 114) / 1000 | 0; grey[i] = v; counts[v]++; }
  // Stretch the 2nd to 98th percentile to full black to white.
  let low = 0, high = 255;
  for (let sum = 0; low < 255 && (sum += counts[low]) < grey.length * .02; low++);
  for (let sum = 0; high > 0 && (sum += counts[high]) < grey.length * .02; high--);
  const range = Math.max(1, high - low);
  for (let i = 0; i < grey.length; i++) { const v = Math.max(0, Math.min(255, (grey[i] - low) * 255 / range)); data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v; }
  g.putImageData(pixels, 0, 0);
  return canvas;
}

/**
 * Reads the date of birth off the photo in this browser: the ID goes nowhere else for this. The files load from
 * noida.fit, only now. Phone photos often come sideways or upside down: each way round is tried until a date shows.
 */
export async function scanId(image: Blob): Promise<IdBirth | null> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, { workerPath: "/ocr/worker.min.js", corePath: "/ocr", langPath: "/ocr", gzip: true, workerBlobURL: false });
  try {
    for (const turn of [0, 90, 270, 180]) {
      const found = findBirthDate((await worker.recognize(await prepare(image, turn), { rotateAuto: true })).data.text);
      if (found) return found;
    }
    // Last try: the photo as it came, in case the clean-up hurt.
    return findBirthDate((await worker.recognize(image, { rotateAuto: true })).data.text);
  } finally { await worker.terminate(); }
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
