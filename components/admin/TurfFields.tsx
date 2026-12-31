"use client";

import type { TurfHire } from "@/lib/turf";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const START: TurfHire = { open: false, dayPrice: 1200, nightPrice: 1800, nightFrom: "20:00", nightTo: "06:00", turfs: 1, blocked: [] };

/** A place's turf hire: prices, night hours and the times that are blocked, on one date or every week. */
export function TurfFields({ value, disabled, onChange }: { value: TurfHire | undefined; disabled: boolean; onChange: (value: TurfHire | undefined) => void }) {
  const set = (change: Partial<TurfHire>) => onChange({ ...(value ?? START), ...change });
  const block = (index: number, change: Partial<TurfHire["blocked"][number]>) => set({ blocked: value!.blocked.map((item, at) => at === index ? { ...item, ...change } : item) });
  const number = (key: "dayPrice" | "nightPrice" | "turfs", label: string) => <label><span>{label}</span><input type="number" min={1} value={value![key]} disabled={disabled} onChange={event => set({ [key]: Number(event.target.value) })} className="admin-field" /></label>;
  const time = (key: "nightFrom" | "nightTo", label: string) => <label><span>{label}</span><input type="time" value={value![key]} disabled={disabled} onChange={event => set({ [key]: event.target.value })} className="admin-field" /></label>;
  return <fieldset className="admin-field-group"><legend>Turf hire</legend>
    <p className="admin-note">Hire the turf in 1.5-hour slots, day and night. Sessions listed at this place close their slots automatically.</p>
    {!value ? <button type="button" className="button-secondary mt-3 min-h-11 px-4" disabled={disabled} onClick={() => set({})}>Set up turf hire</button> : <>
      <label className="admin-checkbox"><input type="checkbox" checked={value.open} disabled={disabled} onChange={event => set({ open: event.target.checked })} /><span>Open for booking</span></label>
      <div className="admin-fields">{number("dayPrice", "Day price per slot (₹)")}{number("nightPrice", "Night price per slot (₹)")}{time("nightFrom", "Night starts")}{time("nightTo", "Night ends")}{number("turfs", "Number of turfs")}</div>
      <p className="mt-4 font-semibold text-white">Blocked times</p>
      {value.blocked.map((item, index) => <div key={index} className="mt-3 rounded-lg border border-border-subtle p-3">
        <label><span>Date</span><input type="date" value={item.date ?? ""} disabled={disabled} onChange={event => block(index, event.target.value ? { date: event.target.value, days: [] } : { date: undefined })} className="admin-field" /></label>
        <p className="admin-note mt-2">Or leave the date empty and block it every week on:</p>
        <div className="admin-checkbox-row">{DAYS.map((day, at) => <label key={day} className="admin-checkbox"><input type="checkbox" checked={item.days.includes(at)} disabled={disabled} onChange={event => block(index, { date: undefined, days: event.target.checked ? [...item.days, at].sort() : item.days.filter(old => old !== at) })} /><span>{day}</span></label>)}</div>
        <div className="admin-fields"><label><span>From</span><input type="time" value={item.from} disabled={disabled} onChange={event => block(index, { from: event.target.value })} className="admin-field" /></label><label><span>To</span><input type="time" value={item.to} disabled={disabled} onChange={event => block(index, { to: event.target.value })} className="admin-field" /></label></div>
        <button type="button" className="button-secondary mt-2 min-h-11 px-4" disabled={disabled} onClick={() => set({ blocked: value.blocked.filter((_, at) => at !== index) })}>Remove</button>
      </div>)}
      <button type="button" className="button-secondary mt-3 min-h-11 px-4" disabled={disabled || value.blocked.length >= 100} onClick={() => set({ blocked: [...value.blocked, { days: [], from: "18:00", to: "19:30" }] })}>Block a time</button>
    </>}
  </fieldset>;
}
