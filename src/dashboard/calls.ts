import type { DateTime } from "luxon";
import { CLINIC, type LocationKey, type ServiceKey } from "../clinic.js";
import { formatSlotDa, nowInClinic } from "../time.js";
import type { Lang } from "./i18n.js";
import { clinicClosed } from "./schedule.js";

// One call as the dashboard shows it, from Retell (retell-calls.ts) or from the demo data below.
export type Outcome = "booked" | "message" | "answered" | "dropped";
export const OUTCOMES: readonly Outcome[] = ["booked", "message", "answered", "dropped"];
export type MessageTopic = "afbud" | "flyt_tid" | "spoergsmaal" | "ring_op" | "andet";

export const SERVICE_LABELS: Record<Lang, Record<ServiceKey, string>> = {
  en: {
    kiropraktor_forundersoegelse: "Chiropractor, first visit",
    kiropraktor_opfoelgning: "Chiropractor, follow-up",
    fysioterapi_foerste: "Physiotherapist, first visit",
    fysioterapi_opfoelgning: "Physiotherapist, follow-up",
  },
  da: {
    kiropraktor_forundersoegelse: CLINIC.services.kiropraktor_forundersoegelse.label,
    kiropraktor_opfoelgning: CLINIC.services.kiropraktor_opfoelgning.label,
    fysioterapi_foerste: CLINIC.services.fysioterapi_foerste.label,
    fysioterapi_opfoelgning: CLINIC.services.fysioterapi_opfoelgning.label,
  },
};

export const TOPIC_LABELS: Record<Lang, Record<MessageTopic, string>> = {
  en: { afbud: "Cancellation", flyt_tid: "Move an appointment", spoergsmaal: "Question", ring_op: "Call me back", andet: "Other" },
  da: { afbud: "Afbud", flyt_tid: "Flyt en tid", spoergsmaal: "Spørgsmål", ring_op: "Ring mig op", andet: "Andet" },
};

export interface Turn {
  who: "agent" | "caller";
  text: string;
}

export interface CallRecord {
  id: string;
  at: DateTime;
  durationSec: number;
  isTest: boolean;
  callerNumber?: string;
  callerName?: string;
  outcome: Outcome;
  summary: { en?: string; da?: string };
  // The fields below are filled by CallSource.get() only.
  booking?: {
    start?: DateTime;
    location?: LocationKey;
    service?: ServiceKey;
    callbackTime?: string;
    reason?: string;
    email?: string;
    failed?: boolean;
  };
  message?: { topic?: MessageTopic; text: string; phone?: string };
  transcript?: Turn[];
  recordingHost?: string;
}

export interface CallSource {
  kind: "live" | "demo";
  list(): Promise<CallRecord[]>;
  get(id: string): Promise<CallRecord | null>;
  recordingUrl(id: string): Promise<string | null>;
}

export function demoCallSource(now?: () => DateTime): CallSource {
  const calls = () => buildDemoCalls(now?.());
  return {
    kind: "demo",
    list: async () => calls(),
    get: async (id) => calls().find((c) => c.id === id) ?? null,
    recordingUrl: async () => null,
  };
}

const GREETING =
  "Hej, du har ringet til Kiropraktorerne. Klinikken har lukket lige nu, men jeg er klinikkens digitale assistent " +
  "og kan hjælpe dig med at bestille en tid eller give en besked videre. Hvad kan jeg hjælpe med?";
const PHONE_HOURS = "mandag til torsdag klokken 7 til 18 og fredag klokken 7 til 16";

const A = (text: string): Turn => ({ who: "agent", text });
const C = (text: string): Turn => ({ who: "caller", text });

export function buildDemoCalls(now: DateTime = nowInClinic()): CallRecord[] {
  const today = now.startOf("day");
  const at = (daysAgo: number, hhmm: string): DateTime => {
    const [h, m] = hhmm.split(":").map(Number);
    return today.minus({ days: daysAgo }).set({ hour: h ?? 0, minute: m ?? 0 });
  };
  // The weekend calls land on the last Saturday before today, whatever day the demo is opened.
  const saturday = (hhmm: string): DateTime => at((today.weekday + 1) % 7 || 7, hhmm);
  // Offered slots fall on the first open day after the call, like the real calendar's lead time.
  const slots = (call: DateTime, times: string[]): DateTime[] => {
    let day = call.startOf("day").plus({ days: 1 });
    while (clinicClosed(day)) day = day.plus({ days: 1 });
    return times.map((t) => {
      const [h, m] = t.split(":").map(Number);
      return day.set({ hour: h ?? 0, minute: m ?? 0 });
    });
  };
  const offer = (s: DateTime[]) => s.map(formatSlotDa).join(", ").replace(/, ([^,]*)$/, " eller $1");

  const c1 = at(1, "19:42");
  const s1 = slots(c1, ["07:30", "08:00", "09:00"]);
  const c3 = at(2, "06:20");
  const s3 = slots(c3, ["13:15", "14:00", "15:30"]);
  const c5 = at(3, "20:05");
  const s5 = slots(c5, ["12:00", "15:00", "16:30"]);

  const calls: CallRecord[] = [
    {
      id: "c-1009",
      at: c1,
      isTest: false,
      durationSec: 198,
      callerName: "Peter Nielsen",
      callerNumber: "+45 •• •• 38 21",
      outcome: "booked",
      summary: { en: "New patient with lower back pain. Booked a first visit in Valby; wants the confirmation call tomorrow morning.", da: "Ny patient med ondt i lænden. Booket til forundersøgelse i Valby og vil ringes op i morgen formiddag for at bekræfte tiden." },
      booking: { location: "valby", service: "kiropraktor_forundersoegelse", start: s1[0]!, callbackTime: "i morgen formiddag", reason: "Ondt i lænden" },
      transcript: [
        A(GREETING),
        C("Hej, jeg vil gerne bestille en tid. Jeg har haft ondt i lænden i en uges tid."),
        A("Det kan jeg hjælpe med. Gælder det kiropraktor eller fysioterapeut, og har du været hos os før?"),
        C("Kiropraktor. Jeg har ikke været hos jer før."),
        A("Vil du helst komme i Valby eller i Dragør?"),
        C("Valby."),
        A("Hvilken dag og hvilket tidspunkt på dagen passer dig bedst?"),
        C("Så hurtigt som muligt, gerne tidligt om morgenen."),
        A(`Jeg har ${offer(s1)}. Passer en af dem?`),
        C("Den første er fin."),
        A("Godt. Hvad er dit fulde navn?"),
        C("Peter Nielsen."),
        A("Er det nummer, du ringer fra, det bedste at ringe til dig på?"),
        C("Ja."),
        A("En af klinikkens medarbejdere ringer for at bekræfte tiden. Hvornår passer det bedst at blive ringet op?"),
        C("I morgen formiddag."),
        A(`Så har jeg en forundersøgelse hos kiropraktor i Valby ${formatSlotDa(s1[0]!)}. Er det korrekt?`),
        C("Ja, det er rigtigt."),
        A('Tiden er reserveret, og vi ringer i morgen formiddag for at bekræfte den. Sig til ved første besøg, hvis du er medlem af Sygeforsikring "danmark". Er der andet, jeg kan hjælpe med?'),
        C("Nej tak, hej hej."),
        A("Tak for opkaldet, og god aften."),
      ],
    },
    {
      id: "c-1008",
      at: at(1, "21:15"),
      isTest: false,
      durationSec: 106,
      callerName: "Hanne Jørgensen",
      callerNumber: "+45 •• •• 90 47",
      outcome: "message",
      summary: { en: "Cancelling tomorrow's 10:00 physiotherapy appointment because she is ill.", da: "Aflyser sin fysioterapitid i morgen kl. 10, fordi hun er blevet syg." },
      message: { topic: "afbud", text: "Aflyser sin tid i morgen kl. 10 hos fysioterapeut, da hun er blevet syg." },
      transcript: [
        A(GREETING),
        C("Hej, jeg skal desværre aflyse min tid i morgen klokken 10 hos fysioterapeuten. Jeg er blevet syg."),
        A("Det er jeg ked af at høre. Jeg kan ikke se aftalerne, men jeg giver gerne en besked videre til klinikken. Hvad er dit fulde navn?"),
        C("Hanne Jørgensen."),
        A("Er det nummer, du ringer fra, det bedste at ringe til dig på?"),
        C("Ja, det er det."),
        A(`Tak. Beskeden er givet videre, og klinikken vender tilbage i telefontiden, ${PHONE_HOURS}. Er der andet, jeg kan hjælpe med?`),
        C("Nej, det var det."),
        A("God bedring, og tak for opkaldet."),
      ],
    },
    {
      id: "c-1007",
      at: c3,
      isTest: false,
      durationSec: 245,
      callerName: "Camilla Friis",
      callerNumber: "+45 •• •• 15 63",
      outcome: "booked",
      summary: { en: "Knee pain after running. Booked a first physiotherapy consultation in Valby and asked for an email confirmation.", da: "Knæsmerter efter løb. Booket til første konsultation hos fysioterapeut i Valby og bad om en bekræftelse på mail." },
      booking: { location: "valby", service: "fysioterapi_foerste", start: s3[1]!, callbackTime: "efter klokken 15", reason: "Knæsmerter efter løb", email: "camilla.friis@example.com" },
      transcript: [
        A(GREETING),
        C("Godmorgen. Jeg har fået ondt i knæet, når jeg løber, og vil gerne se en fysioterapeut."),
        A("Det kan jeg hjælpe med. Har du været hos en af vores fysioterapeuter før?"),
        C("Nej, det bliver første gang."),
        A("Fysioterapi har vi i Valby. Passer det dig?"),
        C("Ja, det er fint."),
        A("Hvilken dag og hvilket tidspunkt på dagen passer dig bedst?"),
        C("Gerne en eftermiddag, så snart som muligt."),
        A(`Jeg har ${offer(s3)}. Passer en af dem?`),
        C("Klokken 14 er perfekt."),
        A("Hvad er dit fulde navn?"),
        C("Camilla Friis."),
        A("Er det nummer, du ringer fra, det bedste at ringe til dig på?"),
        C("Ja."),
        A("En medarbejder ringer for at bekræfte tiden. Hvornår passer det bedst at blive ringet op?"),
        C("Efter klokken 15. Kan jeg også få en bekræftelse på mail?"),
        A("Selvfølgelig. Hvad er din mailadresse?"),
        C("Camilla punktum friis snabel-a example punktum com."),
        A("Det var camilla.friis@example.com. Er det rigtigt?"),
        C("Ja."),
        A(`Så har jeg en første konsultation hos fysioterapeut i Valby ${formatSlotDa(s3[1]!)}. Skal jeg reservere den?`),
        C("Ja tak."),
        A("Tiden er reserveret, og der er sendt en mail til dig. Vi ringer efter klokken 15 for at bekræfte. Er der andet?"),
        C("Nej, tusind tak."),
        A("Tak for opkaldet, og god dag."),
      ],
    },
    {
      id: "c-1006",
      at: at(2, "18:35"),
      isTest: false,
      durationSec: 72,
      callerNumber: "+45 •• •• 72 08",
      outcome: "answered",
      summary: { en: "Asked about physiotherapy prices and referrals. Answered from the clinic facts; no follow-up needed.", da: "Spurgte om priser på fysioterapi og om henvisning. Fik svar ud fra klinikkens oplysninger; ingen opfølgning nødvendig." },
      transcript: [
        A(GREETING),
        C("Hej, hvad koster det at gå til fysioterapeut hos jer?"),
        A("Fysioterapi koster 475 kroner første gang og 432 kroner for en opfølgende behandling."),
        C("Okay. Skal jeg have en henvisning fra lægen?"),
        A("Til kiropraktik kræves ingen henvisning. Til fysioterapi kan jeg give en besked videre, så klinikken ringer dig op med svar."),
        C("Nej, det er fint. Jeg ringer selv i morgen."),
        A("Det gør du bare. Er der andet, jeg kan hjælpe med?"),
        C("Nej tak."),
        A("Tak for opkaldet, og god aften."),
      ],
    },
    {
      id: "c-1005",
      at: c5,
      isTest: false,
      durationSec: 171,
      callerName: "Lars Mikkelsen",
      callerNumber: "+45 •• •• 51 94",
      outcome: "booked",
      summary: { en: "Existing patient. Booked a chiropractor follow-up in Dragør; gave a different call-back number.", da: "Kendt patient. Booket til opfølgende behandling hos kiropraktor i Dragør og oplyste et andet nummer at ringe på." },
      booking: { location: "dragoer", service: "kiropraktor_opfoelgning", start: s5[1]!, callbackTime: "i morgen mellem 12 og 13", reason: "Opfølgning, nakke" },
      transcript: [
        A(GREETING),
        C("Hej, jeg skal have en ny tid hos kiropraktoren i Dragør. Det er en opfølgning på min nakke."),
        A("Det kan jeg hjælpe med. Hvilken dag og hvilket tidspunkt på dagen passer dig bedst?"),
        C("Gerne sidst på eftermiddagen."),
        A(`Jeg har ${offer(s5)}. Passer en af dem?`),
        C("Klokken 15 passer godt."),
        A("Hvad er dit fulde navn?"),
        C("Lars Mikkelsen."),
        A("Er det nummer, du ringer fra, det bedste at ringe til dig på?"),
        C("Nej, ring hellere på mit arbejdsnummer."),
        A("Hvilket nummer skal vi ringe på?"),
        C("Det er 20 51 51 94."),
        A("Tyve, enoghalvtreds, enoghalvtreds, fireoghalvfems. Er det rigtigt?"),
        C("Ja."),
        A("Hvornår passer det bedst, at en medarbejder ringer for at bekræfte tiden?"),
        C("I morgen mellem 12 og 13."),
        A(`Så har jeg en opfølgende behandling hos kiropraktor i Dragør ${formatSlotDa(s5[1]!)}. Er det korrekt?`),
        C("Ja."),
        A("Tiden er reserveret, og vi ringer i morgen mellem 12 og 13. Er der andet, jeg kan hjælpe med?"),
        C("Nej, det var det. Tak."),
        A("Tak for opkaldet."),
      ],
    },
    {
      id: "c-1004",
      at: at(4, "22:48"),
      isTest: false,
      durationSec: 118,
      callerName: "Birgitte Hansen",
      callerNumber: "+45 •• •• 26 70",
      outcome: "message",
      summary: { en: "Wants to move her Tuesday appointment to later in the week.", da: "Vil gerne flytte sin tid tirsdag til senere på ugen." },
      message: { topic: "flyt_tid", text: "Vil gerne flytte sin tid tirsdag til torsdag eller fredag samme uge, gerne om eftermiddagen." },
      transcript: [
        A(GREETING),
        C("Hej, jeg har en tid på tirsdag, men jeg kan ikke komme. Kan jeg flytte den til senere på ugen?"),
        A("Jeg kan ikke se eller flytte aftaler, men jeg giver gerne en besked videre, så klinikken ringer dig op. Hvad er dit fulde navn?"),
        C("Birgitte Hansen."),
        A("Hvilke dage kunne du i stedet?"),
        C("Torsdag eller fredag, gerne om eftermiddagen."),
        A("Er det nummer, du ringer fra, det bedste at ringe til dig på?"),
        C("Ja."),
        A(`Beskeden er givet videre, og klinikken vender tilbage i telefontiden, ${PHONE_HOURS}. Er der andet?`),
        C("Nej tak, god aften."),
        A("I lige måde, og tak for opkaldet."),
      ],
    },
    {
      id: "c-1003",
      at: saturday("11:30"),
      isTest: false,
      durationSec: 134,
      callerName: "Thomas Bach",
      callerNumber: "+45 •• •• 83 12",
      outcome: "message",
      summary: { en: "Wanted physiotherapy in Dragør, which isn't offered there. Declined Valby for now and asked to be called back.", da: "Ønskede fysioterapi i Dragør, hvor det ikke tilbydes. Takkede nej til Valby indtil videre og bad om at blive ringet op." },
      message: { topic: "ring_op", text: "Ønsker fysioterapi tæt på Dragør. Vil gerne ringes op om muligheden for fysioterapi i Valby." },
      transcript: [
        A(GREETING),
        C("Hej, kan jeg bestille en tid hos en fysioterapeut i Dragør?"),
        A("I Dragør tilbyder vi kun kiropraktik. Fysioterapi har vi i Valby. Vil du have en tid der i stedet?"),
        C("Hmm, det ved jeg ikke. Det er lidt langt for mig."),
        A("Det forstår jeg. Skal jeg give en besked videre, så klinikken ringer dig op?"),
        C("Ja, det vil jeg gerne."),
        A("Hvad er dit fulde navn?"),
        C("Thomas Bach."),
        A("Er det nummer, du ringer fra, det bedste at ringe til dig på?"),
        C("Ja."),
        A(`Beskeden er givet videre, og klinikken ringer dig op i telefontiden, ${PHONE_HOURS}. Er der andet?`),
        C("Nej, tak skal du have."),
        A("Tak for opkaldet, og god weekend."),
      ],
    },
    {
      id: "c-1002",
      at: saturday("09:15"),
      isTest: false,
      durationSec: 95,
      callerNumber: "+45 •• •• 64 39",
      outcome: "answered",
      summary: { en: "Acute back pain at the weekend. Referred to the on-call chiropractor service (Kiropraktorvagten, 42 94 29 77).", da: "Akutte rygsmerter i weekenden. Henvist til Kiropraktorvagten (42 94 29 77)." },
      transcript: [
        A(GREETING),
        C("Hej, jeg har fået et hold i ryggen i morges og kan næsten ikke gå. Kan jeg komme til i dag?"),
        A("Det lyder ubehageligt. Klinikken har lukket i weekenden, men Kiropraktorvagten har åbent i dag mellem klokken 8 og 16 på 42 94 29 77."),
        C("Okay, hvad var nummeret igen?"),
        A("Toogfyrre, fireoghalvfems, niogtyve, syvoghalvfjerds. Vil du også have, at jeg bestiller en tid hos os i næste uge?"),
        C("Nej tak, jeg ringer til vagten først."),
        A("Det er en god idé. God bedring, og tak for opkaldet."),
      ],
    },
    {
      id: "c-1001",
      at: at(5, "23:05"),
      isTest: false,
      durationSec: 24,
      callerNumber: "+45 •• •• 08 55",
      outcome: "dropped",
      summary: { en: "Caller hung up without saying anything.", da: "Opkalderen lagde på uden at sige noget." },
      transcript: [A(GREETING), A("Hallo, er du der stadig?")],
    },
  ];
  return calls.sort((a, b) => b.at.toMillis() - a.at.toMillis());
}

export function formatDuration(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}
