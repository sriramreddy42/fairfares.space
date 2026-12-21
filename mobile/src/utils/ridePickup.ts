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
