import type { RideInput } from "../types";

export type ListingStep = 1 | 2 | 3 | 4;

function validDay(value: string) {
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function timeMinutes(value: string) {
  const match = /^(0?[1-9]|1[0-2]):([0-5]\d)\s*(AM|PM)$/i.exec(value.trim());
  if (!match) return NaN;
  return (Number(match[1]) % 12 + (match[3].toUpperCase() === "PM" ? 12 : 0)) * 60 + Number(match[2]);
}

export function listingError(form: RideInput, step: ListingStep, now = Date.now()): string | undefined {
  if (step === 1) {
    const pickup = timeMinutes(form.pickupTime);
    if (!validDay(form.pickupDate) || !Number.isFinite(pickup)) return "Choose a pickup date and time.";
    const departure = new Date(form.pickupDate + "T00:00:00");
    if (departure.setMinutes(pickup) <= now) return "Choose a future pickup date and time.";
    if (form.roundTrip) {
      const day = form.returnDate || form.pickupDate;
      const time = timeMinutes(form.returnTime || "5:00 PM");
      if (!validDay(day) || !Number.isFinite(time)) return "Choose a return date and time.";
      if (day < form.pickupDate || (day === form.pickupDate && time <= pickup)) {
        return "Choose a return date and time after pickup.";
      }
    }
    if (!/^[1-8]$/.test(form.seats.trim())) return "Enter 1 to 8 available seats.";
    const contribution = form.contributionPerSeat.trim();
    if (contribution && (!/^(?:\d+\.?\d*|\.\d+)$/.test(contribution) || Number(contribution) > 5000)) {
      return "Enter a contribution between 0 and 5,000 per seat or leave it blank.";
    }
  }
  if (step === 2) {
    const dates = form.recurrenceDates || [];
    const start = Date.parse(form.pickupDate);
    if (dates.length > 20 || dates.some(day => !validDay(day) || day < form.pickupDate || Date.parse(day) > start + 19 * 86400000)) {
      return "Choose repeat dates within 20 days starting with your pickup date.";
    }
  }
  if (step === 3) {
    const missing = [];
    if (!form.vehicleMakeModel?.trim()) missing.push("vehicle make");
    if (!form.vehicleModel?.trim()) missing.push("model");
    if (!form.licensePlate?.trim()) missing.push("number plate");
    if (missing.length) return "Please enter your " + missing.join(", ") + ".";
  }
}
