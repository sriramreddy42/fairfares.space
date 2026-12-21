type Address = {
  streetNumber?: string | null;
  street?: string | null;
  name?: string | null;
  district?: string | null;
};

export function pickupLabels(address: Address | undefined, city: string) {
  const join = (parts: (string | null | undefined)[]) =>
    [...new Set(parts.map(value => value?.trim()).filter(Boolean))].join(", ");
  const district = address?.district?.trim();
  const area = join([district === city.split(",")[0].trim() ? "" : district, city]);
  const street = address?.street
    ? [address.streetNumber, address.street].filter(Boolean).join(" ")
    : address?.name;
  const detail = street && !area.split(", ").includes(street) ? street : "";
  return { area, detail: join([detail, area]) };
}

export function usablePickupFix(timestamp: number, accuracy: number | null, now = Date.now()) {
  return Math.abs(now - timestamp) <= 30000 && accuracy != null && accuracy >= 0 && accuracy <= 100;
}

export async function withinPickupDeadline<T>(request: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), ms); })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

type PickupPosition = { timestamp: number; coords: { accuracy: number | null } };

export async function resolvePickupPosition<T extends PickupPosition>(
  lastKnown: () => Promise<T | null>,
  fresh: () => Promise<T>,
  active: () => boolean
) {
  // Don't start a second GPS acquisition when the phone already has a recent precise fix.
  const cached = await withinPickupDeadline(lastKnown().catch(() => null), 250);
  if (!active()) return;
  if (cached && usablePickupFix(cached.timestamp, cached.coords.accuracy) &&
      Math.abs(Date.now() - cached.timestamp) <= 10000 && cached.coords.accuracy! <= 25) return cached;
  return withinPickupDeadline(fresh(), 6000);
}
