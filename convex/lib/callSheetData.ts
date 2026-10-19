import { Infer, v } from "convex/values";

export const scheduleBlockValidator = v.object({
  id: v.string(), // client-generated, stable across edits for React keys
  start: v.string(), // "HH:MM"
  end: v.optional(v.string()),
  title: v.string(),
  notes: v.optional(v.string()),
});

export const crewRowValidator = v.object({
  id: v.string(),
  personId: v.optional(v.id("people")),
  name: v.string(),
  role: v.string(),
  callTime: v.string(), // "HH:MM"; defaults to general call
  phone: v.optional(v.string()),
  email: v.optional(v.string()),
  notes: v.optional(v.string()),
  reportsTo: v.optional(v.string()),
});

export const contactRowValidator = v.object({
  id: v.string(),
  name: v.string(),
  role: v.string(),
  phone: v.string(),
});

export const locationEntryValidator = v.object({
  id: v.string(),
  locationId: v.optional(v.id("locations")),
  name: v.string(),
  address: v.string(),
  // Carried onto the sheet so it can print a map. Absent for a location that
  // has never been placed, and for every sheet drafted before maps were on it.
  lat: v.optional(v.number()),
  lng: v.optional(v.number()),
  plusCode: v.optional(v.string()),
  parkingNotes: v.optional(v.string()),
  accessNotes: v.optional(v.string()),
  nearestHospital: v.optional(v.string()),
  satNav: v.optional(v.string()),
  publicTransport: v.optional(v.string()),
  nearestTube: v.optional(v.string()),
  nearestRail: v.optional(v.string()),
  nearestPoliceStation: v.optional(v.string()),
  notes: v.optional(v.string()),
});

/**
 * Where the unit parks, for the production as a whole. Free text throughout:
 * `where` is the short answer ("the NCP on Great Eastern Street, level 2"),
 * `address` is for a sat nav, and `notes` carries what does not fit either —
 * cost, permits, loading, the gate code. Each is optional; a sheet prints
 * only the ones that are filled in.
 */
export const parkingValidator = v.object({
  where: v.optional(v.string()),
  address: v.optional(v.string()),
  notes: v.optional(v.string()),
});

export type Parking = Infer<typeof parkingValidator>;

/** The parking with blanks removed, or undefined when nothing is left to say. */
export function cleanParking(parking: Parking | null | undefined): Parking | undefined {
  if (!parking) return undefined;
  const where = parking.where?.trim() || undefined;
  const address = parking.address?.trim() || undefined;
  const notes = parking.notes?.trim() || undefined;
  return where || address || notes ? { where, address, notes } : undefined;
}

export const accommodationValidator = v.object({
  name: v.string(),
  address: v.optional(v.string()),
  phone: v.optional(v.string()),
  checkIn: v.optional(v.string()),
  bookingRef: v.optional(v.string()),
  notes: v.optional(v.string()),
});

/**
 * A hotel as the sheet prints it: one of the production's accommodation
 * entries, copied on when the sheet is laid out so the document still reads
 * the same after the booking is edited.
 */
export const hotelValidator = v.object({
  id: v.string(),
  name: v.string(),
  address: v.optional(v.string()),
  phone: v.optional(v.string()),
  checkIn: v.optional(v.string()),
  nights: v.optional(v.number()),
  bookingRef: v.optional(v.string()),
  notes: v.optional(v.string()),
});

/**
 * A further date on a combined call sheet.
 *
 * The first date is the sheet's own top-level fields, as it always was; these
 * are the ones after it. Only what changes from day to day lives here — the
 * crew, contacts, kit and hotel are the production's and are printed once.
 */
export const sheetDayValidator = v.object({
  id: v.string(),
  shootDayId: v.optional(v.id("shootDays")),
  date: v.string(), // "YYYY-MM-DD"
  label: v.optional(v.string()),
  generalCallTime: v.string(),
  schedule: v.array(scheduleBlockValidator),
  locations: v.array(locationEntryValidator),
  weatherSummary: v.optional(v.string()),
  sunrise: v.optional(v.string()),
  sunset: v.optional(v.string()),
});

export const sectionRowValidator = v.object({
  id: v.string(),
  personId: v.optional(v.id("people")),
  name: v.string(),
  role: v.string(),
  callTime: v.optional(v.string()),
  phone: v.optional(v.string()),
  email: v.optional(v.string()),
  reportsTo: v.optional(v.string()),
  notes: v.optional(v.string()),
});

export const contactSectionValidator = v.object({
  id: v.string(),
  title: v.string(),
  rows: v.array(sectionRowValidator),
});

export const callTimeValidator = v.object({
  id: v.string(),
  label: v.string(),
  time: v.string(),
});

export const equipmentRowValidator = v.object({
  id: v.string(),
  supplier: v.optional(v.string()),
  item: v.string(),
});

export const cameraInfoValidator = v.object({
  recordingFormat: v.optional(v.string()),
  frameRate: v.optional(v.string()),
  aspectRatios: v.optional(v.string()),
  namingConvention: v.optional(v.string()),
  otherNotes: v.optional(v.string()),
});

export const invoicingValidator = v.object({
  legalName: v.optional(v.string()),
  companyNumber: v.optional(v.string()),
  vatNumber: v.optional(v.string()),
  invoiceEmail: v.optional(v.string()),
  receiptsNote: v.optional(v.string()),
});

export const callSheetDataValidator = v.object({
  title: v.string(), // production title, defaults to project name
  date: v.string(), // "YYYY-MM-DD"
  generalCallTime: v.string(), // "HH:MM"
  productionCompany: v.string(),
  clientName: v.optional(v.string()),
  locations: v.array(locationEntryValidator),
  schedule: v.array(scheduleBlockValidator),
  // Production-wide parking, printed once under its own heading.
  parking: v.optional(parkingValidator),
  crew: v.array(crewRowValidator),
  contacts: v.array(contactRowValidator),
  notes: v.optional(v.string()),
  // What everybody has to know before they read anything else — a road
  // closure, a change of unit base, a client on set. Printed at the top
  // rather than filed under notes at the bottom.
  importantNotices: v.optional(v.string()),
  safetyNotes: v.optional(v.string()),
  weatherSummary: v.optional(v.string()),
  sunrise: v.optional(v.string()),
  sunset: v.optional(v.string()),
  // Where the unit slept, on sheets drafted when a hotel was held per shoot
  // day. Superseded by `hotels`; still read so those sheets print as before.
  accommodation: v.optional(accommodationValidator),
  // Where the unit sleeps: the production's accommodation list.
  hotels: v.optional(v.array(hotelValidator)),
  // What the first date is called — "Day 1: interviews". Printed on a
  // combined sheet, where the dates need telling apart.
  dayLabel: v.optional(v.string()),
  // The dates after the first on a sheet that covers several. Absent or empty
  // on an ordinary one-day sheet.
  extraDays: v.optional(v.array(sheetDayValidator)),
  callTimes: v.optional(v.array(callTimeValidator)),
  crewSectionTitle: v.optional(v.string()),
  contactSections: v.optional(v.array(contactSectionValidator)),
  camera: v.optional(cameraInfoValidator),
  equipment: v.optional(v.array(equipmentRowValidator)),
  branding: v.optional(
    v.object({ logoUrl: v.optional(v.string()), brandColor: v.optional(v.string()) })
  ),
  invoicing: v.optional(invoicingValidator),
  confidential: v.optional(v.boolean()),
});

export type CallSheetData = Infer<typeof callSheetDataValidator>;
export type ScheduleBlock = Infer<typeof scheduleBlockValidator>;
export type CrewRow = Infer<typeof crewRowValidator>;
export type ContactRow = Infer<typeof contactRowValidator>;
export type LocationEntry = Infer<typeof locationEntryValidator>;
export type SectionRow = Infer<typeof sectionRowValidator>;
export type ContactSection = Infer<typeof contactSectionValidator>;
export type CallTimeEntry = Infer<typeof callTimeValidator>;
export type EquipmentRow = Infer<typeof equipmentRowValidator>;
export type CameraInfo = Infer<typeof cameraInfoValidator>;
export type Hotel = Infer<typeof hotelValidator>;
export type SheetDay = Infer<typeof sheetDayValidator>;

/**
 * Every date the sheet covers, in order, the first one included.
 *
 * The first date keeps the sheet's own call times; the rest have only a
 * general call, which is all a day block holds.
 */
export function sheetDays(data: CallSheetData): (SheetDay & { callTimes?: CallTimeEntry[] })[] {
  const first = {
    id: "day-1",
    date: data.date,
    label: data.dayLabel,
    generalCallTime: data.generalCallTime,
    callTimes: data.callTimes,
    schedule: data.schedule,
    locations: data.locations,
    weatherSummary: data.weatherSummary,
    sunrise: data.sunrise,
    sunset: data.sunset,
  };
  return [first, ...(data.extraDays ?? [])];
}

/** The hotels to print, reading a sheet from before the list as its one hotel. */
export function sheetHotels(data: CallSheetData): Hotel[] {
  if (data.hotels) return data.hotels;
  return data.accommodation ? [{ id: "hotel-legacy", ...data.accommodation }] : [];
}

/**
 * One-way, idempotent migration: fold the deprecated flat `contacts[]` into a
 * "Key contacts" section so every group lives in `contactSections[]`. Safe to
 * call on already-migrated data (no-op when `contacts` is empty).
 */
export function migrateLegacyContacts(data: CallSheetData): CallSheetData {
  if (!data.contacts || data.contacts.length === 0) return data;
  const rows: SectionRow[] = data.contacts.map((c) => ({
    id: c.id,
    name: c.name,
    role: c.role,
    phone: c.phone || undefined,
  }));
  const section: ContactSection = {
    id: `sec-legacy-${data.contacts[0].id}`,
    title: "Key contacts",
    rows,
  };
  return {
    ...data,
    contacts: [],
    contactSections: [...(data.contactSections ?? []), section],
  };
}
