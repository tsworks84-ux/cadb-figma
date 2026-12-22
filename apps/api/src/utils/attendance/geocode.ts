import { prisma } from "@cadb/db";

/**
 * Place names for attendance punches.
 *
 * WhatsApp only sends a name/address when someone picks a place from its list;
 * a "send your current location" share is bare coordinates. Those are turned into
 * an address with Google's Geocoding API so admins can read where a punch came
 * from without opening the map.
 *
 * Environment:
 *   GOOGLE_MAPS_API_KEY   key with the Geocoding API enabled. Unset = no lookups;
 *                         punches still record and show the Map link.
 *
 * Lookups run after the punch is saved and the employee has had their reply, so a
 * slow or failing Google call never delays or breaks a punch. Anything missed is
 * retried by the hourly backfill.
 */

const ENDPOINT = "https://maps.googleapis.com/maps/api/geocode/json";

export function geocodingConfigured(): boolean {
  return Boolean(process.env.GOOGLE_MAPS_API_KEY);
}

/** A readable address for a coordinate, or null if none could be found. */
export async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return null;

  const url = `${ENDPOINT}?latlng=${lat},${lng}&language=en&region=in&key=${encodeURIComponent(key)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`Geocoding HTTP ${res.status}`);
  const body = (await res.json()) as {
    status: string;
    error_message?: string;
    results?: { formatted_address: string; types: string[] }[];
  };
  if (body.status === "ZERO_RESULTS") return null;
  if (body.status !== "OK") throw new Error(`Geocoding ${body.status}${body.error_message ? `: ${body.error_message}` : ""}`);

  // The first result is often a bare plus code ("7JCP+2Q Bengaluru"), which tells
  // an admin nothing. Prefer the first real address.
  const best = body.results?.find((r) => !r.types.includes("plus_code")) ?? body.results?.[0];
  if (!best) return null;
  return best.formatted_address.replace(/,\s*India$/, "").trim() || null;
}

/**
 * Reuse the address of an earlier punch within ~30 m. Staff punch from the same few
 * places every day, so this keeps Google calls far below the free monthly allowance.
 * 0.0003° is ~33 m of latitude and ~32 m of longitude at Indian latitudes.
 */
async function nearbyAddress(lat: number, lng: number): Promise<string | null> {
  const d = 0.0003;
  const hit = await prisma.attendancePunch.findFirst({
    where: {
      placeAddress: { not: null },
      latitude: { gte: lat - d, lte: lat + d },
      longitude: { gte: lng - d, lte: lng + d },
    },
    orderBy: { at: "desc" },
    select: { placeAddress: true },
  });
  return hit?.placeAddress ?? null;
}

/** Fill one punch's address. Never throws: a failed lookup is left for the backfill. */
export async function fillPunchAddress(punchId: string): Promise<void> {
  if (!geocodingConfigured()) return;
  try {
    const p = await prisma.attendancePunch.findUnique({
      where: { id: punchId },
      select: { latitude: true, longitude: true, placeAddress: true },
    });
    if (!p || p.placeAddress || p.latitude == null || p.longitude == null) return;
    const address = (await nearbyAddress(p.latitude, p.longitude)) ?? (await reverseGeocode(p.latitude, p.longitude));
    if (address) await prisma.attendancePunch.update({ where: { id: punchId }, data: { placeAddress: address } });
  } catch (err: any) {
    console.error(`Attendance: address lookup failed for punch ${punchId}: ${err?.message ?? err}`);
  }
}

/** Address any punches that still lack one (e.g. a lookup failed, or the key was added later). */
export async function backfillPunchAddresses(limit = 100): Promise<number> {
  if (!geocodingConfigured()) return 0;
  const missing = await prisma.attendancePunch.findMany({
    where: { placeAddress: null, latitude: { not: null }, longitude: { not: null } },
    orderBy: { at: "desc" },
    take: limit,
    select: { id: true },
  });
  for (const { id } of missing) await fillPunchAddress(id);
  return missing.length;
}
