"use client";

import { ArrowRight } from "lucide-react";
import { CHOOSE_TIER_EVENT } from "@/components/participation/useEventBooking";

/** Picks a team's ticket type, then presses whichever Get ticket button is on screen (side panel or phone bar). */
export function DoomTeamButton({ tierId, team }: { tierId: string; team: string }) {
  function join() {
    window.dispatchEvent(new CustomEvent(CHOOSE_TIER_EVENT, { detail: tierId }));
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-booking-action]"));
    // A visible, enabled Get ticket button; never one that would cancel a spot already booked.
    const target = buttons.find(button => button.getClientRects().length > 0 && !button.disabled && button.getAttribute("aria-pressed") !== "true");
    if (target) target.click();
    else document.querySelector("#event-actions-heading")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  return <button type="button" onClick={join} className="doom-join">Join Team {team}<ArrowRight aria-hidden="true" /></button>;
}
