// Clinic facts from kiropraktorerne.dk (read 2026-12-08). Durations and holiday closures are demo assumptions.

export const SERVICE_KEYS = [
  "kiropraktor_forundersoegelse",
  "kiropraktor_opfoelgning",
  "fysioterapi_foerste",
  "fysioterapi_opfoelgning",
] as const;
export type ServiceKey = (typeof SERVICE_KEYS)[number];

export const LOCATION_KEYS = ["valby", "dragoer"] as const;
export type LocationKey = (typeof LOCATION_KEYS)[number];

export interface Service {
  label: string;
  minutes: number;
}

export interface Location {
  label: string;
  address: string;
  directions: string;
  services: readonly ServiceKey[];
}

export const CLINIC = {
  name: "Kiropraktorerne",
  timeZone: "Europe/Copenhagen",
  phoneDisplay: "36 44 01 33",
  phoneHoursText: "mandag–torsdag kl. 7–18 og fredag kl. 7–16",
  // ISO weekday (1 = Monday) → opening hours; weekdays not listed are closed.
  openingHours: {
    1: { open: "07:00", close: "18:00" },
    2: { open: "07:00", close: "18:00" },
    3: { open: "07:00", close: "18:00" },
    4: { open: "07:00", close: "18:00" },
    5: { open: "07:00", close: "16:00" },
  } as Record<number, { open: string; close: string } | undefined>,
  closedDates: ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-31", "2027-01-01"],
  services: {
    kiropraktor_forundersoegelse: { label: "Forundersøgelse hos kiropraktor", minutes: 30 },
    kiropraktor_opfoelgning: { label: "Opfølgende behandling hos kiropraktor", minutes: 15 },
    fysioterapi_foerste: { label: "Første konsultation hos fysioterapeut", minutes: 45 },
    fysioterapi_opfoelgning: { label: "Opfølgende behandling hos fysioterapeut", minutes: 30 },
  } satisfies Record<ServiceKey, Service>,
  locations: {
    valby: {
      label: "Valby",
      address: "Gearhalsvej 1, st., 2500 Valby",
      directions: "Indgang fra Pakkerivej. Gratis parkering i 1 time lige ved døren (fra kl. 8).",
      services: SERVICE_KEYS,
    },
    // The site lists only a chiropractor in Dragør.
    dragoer: {
      label: "Dragør",
      address: "A.P. Møllers Allé 43C, 2791 Dragør",
      directions: "Indgang via ProWorkout.",
      services: ["kiropraktor_forundersoegelse", "kiropraktor_opfoelgning"],
    },
  } satisfies Record<LocationKey, Location>,
  cancellationText:
    "Tider før kl. 10 skal aflyses senest dagen før inden for klinikkens åbningstid. " +
    "Øvrige tider skal aflyses senest kl. 9 samme dag. Ellers opkræves et udeblivelsesgebyr.",
} as const;

export function serviceOffered(location: LocationKey, service: ServiceKey): boolean {
  return (CLINIC.locations[location].services as readonly ServiceKey[]).includes(service);
}
