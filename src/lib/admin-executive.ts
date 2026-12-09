import type { AmbassadorApplication, Registration } from "@prisma/client";
import { getPaidInCash, getPaymentStatus, type PaymentStatus } from "./participants";
import { cnicGender, hasSubmittedAmbassador, submittedAmbassadorCode } from "./registration-statistics";
import { getHncChoices, getTransportPreference, getUgxGame } from "./validation/event-registration";

export const EXECUTIVE_EVENTS = { "hack-n-connect": "HNC", ugx: "UGX" } as const;
export type ExecutiveEvent = keyof typeof EXECUTIVE_EVENTS;
export type ExecutiveView = "all" | ExecutiveEvent;
export type ExecutiveScope = "active" | "all";
export type ExecutiveAmbassadorFilter = "all" | "with" | "without";
type Ambassador = Pick<AmbassadorApplication, "code" | "fullName">;
export type ExecutiveInput = Pick<Registration,
  "id" | "cnic" | "email" | "city" | "university" | "ambassador" | "formData" |
  "paymentPaid" | "paymentDisposition" | "ambassadorVerifiedAt" | "paymentProofPath"
> & { event: { slug: string } };

export function isExecutiveEvent(slug: string): slug is ExecutiveEvent {
  return Object.hasOwn(EXECUTIVE_EVENTS, slug);
}

const clean = (value: string | null) => (value ?? "").trim().replace(/\s+/g, " ");
const keyFor = (value: string | null) => clean(value).toLowerCase();
const choiceCounts = () => ({ Yes: 0, No: 0, Unspecified: 0 });

// Presentation-only grouping for institutions the project has standardized.
// Keep submitted records intact; do not guess aliases for other universities.
function universityLabel(value: string | null) {
  const label = clean(value);
  const compact = label.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (/^(air|airuniversity|airuniveristy)(islamabad|isb|islamabadcampus)?$/.test(compact)) return "Air University";
  if (/^(nutech|nationaluniversityoftechnology)(islamabad|isb)?$/.test(compact)) return "NUTECH";
  if (/^(ist|instituteofspacescience|instituteofspacesciences|instituteofspacetechnology)(islamabad|isb)?$/.test(compact)) return "IST";
  if (/^comsats(?:$|university|institute|islamabad|isb|lahore|abbottabad|wah|sahiwal|attock|vehari)/.test(compact)) return "Comsats Islamabad";
  return label;
}

function identity(row: ExecutiveInput) {
  const cnic = row.cnic?.replace(/[^0-9]/g, "");
  return cnic?.length === 13 ? `cnic:${cnic}` : keyFor(row.email) ? `email:${keyFor(row.email)}` : `id:${row.id}`;
}

/** Exclusive reporting stages; the stored NETRONiX review status stays separate. */
export function executivePaymentStage(row: Pick<ExecutiveInput, "paymentPaid" | "paymentDisposition" | "paymentProofPath" | "ambassadorVerifiedAt">) {
  const status = getPaymentStatus(row);
  if (status === "rejected" || status === "refunded") return status;
  if (status === "paid") {
    if (!row.paymentProofPath) return "netronixNoScreenshot";
    return row.ambassadorVerifiedAt ? "fullyVerified" : "netronixScreenshot";
  }
  if (!row.paymentProofPath) return "noScreenshotPending";
  return row.ambassadorVerifiedAt ? "ambassadorPaid" : "screenshotPending";
}

function summarize(registrations: ExecutiveInput[], ambassadors: Ambassador[]) {
  const payment: Record<PaymentStatus, number> = { pending: 0, paid: 0, refunded: 0, rejected: 0 };
  const gender = { Male: 0, Female: 0, Unspecified: 0 };
  const transport = choiceCounts();
  const socials = choiceCounts();
  const hncTypes = { Participant: 0, Observer: 0, Unspecified: 0 };
  const ugxGames = { FC26: 0, "Tekken 8": 0, Unspecified: 0 };
  const eventCounts = { "hack-n-connect": 0, ugx: 0 };
  const byCode = new Map(ambassadors.map((ambassador) => [String(ambassador.code), ambassador]));
  // Only a unique, exact legacy name match can establish a referral without a code.
  const byName = new Map<string, Ambassador | null>();
  for (const ambassador of ambassadors) {
    const key = keyFor(ambassador.fullName);
    byName.set(key, byName.has(key) ? null : ambassador);
  }
  const referrals = new Map<number, { code: number; name: string; registrations: number; verified: number; people: Set<string> }>();
  const universities = new Map<string, { name: string; registrations: number; verified: number }>();
  const transportGroups = new Map<string, { name: string; source: "university" | "city" | "unspecified"; hnc: number; ugx: number; registrations: number }>();
  const cities = new Map<string, { name: string; registrations: number }>();
  const people = new Set<string>();
  const paidPeople = new Set<string>();
  const paymentStages = { screenshotPending: 0, ambassadorPaid: 0, fullyVerified: 0, netronixScreenshot: 0, netronixNoScreenshot: 0, noScreenshotPending: 0, rejected: 0, refunded: 0 };
  let paidRegistrations = 0;
  let proofs = 0, ambassadorVerified = 0, awaitingNetronix = 0, cash = 0, cashPending = 0;
  let withAmbassador = 0, unlinkedReferrals = 0, missingUniversity = 0, missingCity = 0;
  for (const row of registrations) {
    const event = row.event.slug;
    if (!isExecutiveEvent(event)) continue;
    const status = getPaymentStatus(row);
    const person = identity(row);
    const stage = executivePaymentStage(row);
    paymentStages[stage]++;
    if (stage === "ambassadorPaid" || stage === "fullyVerified" || stage === "netronixScreenshot" || stage === "netronixNoScreenshot") {
      paidRegistrations++;
      paidPeople.add(person);
    }
    people.add(person);
    eventCounts[event]++;
    payment[status]++;
    gender[cnicGender(row.cnic)]++;
    transport[getTransportPreference(row.formData) ?? "Unspecified"]++;
    if (row.paymentProofPath) proofs++;
    if (row.ambassadorVerifiedAt) {
      ambassadorVerified++;
      if (status === "pending") awaitingNetronix++;
    }
    if (getPaidInCash(row.formData)) {
      cash++;
      if (status === "pending") cashPending++;
    }
    if (event === "hack-n-connect") {
      const choices = getHncChoices(row.formData);
      hncTypes[choices.registrationType ?? "Unspecified"]++;
      socials[choices.socials ?? "Unspecified"]++;
    } else ugxGames[getUgxGame(row.formData) ?? "Unspecified"]++;

    if (hasSubmittedAmbassador(row.ambassador, row.formData)) {
      withAmbassador++;
      const code = submittedAmbassadorCode(row.formData);
      const ambassador = code ? byCode.get(code) : byName.get(keyFor(row.ambassador));
      if (ambassador) {
        const group = referrals.get(ambassador.code) ?? { code: ambassador.code, name: ambassador.fullName, registrations: 0, verified: 0, people: new Set<string>() };
        group.registrations++;
        group.people.add(person);
        if (status === "paid") group.verified++;
        referrals.set(ambassador.code, group);
      } else unlinkedReferrals++;
    }

    const university = universityLabel(row.university);
    const city = clean(row.city);
    if (!university) missingUniversity++;
    else {
      const group = universities.get(keyFor(university)) ?? { name: university, registrations: 0, verified: 0 };
      group.registrations++;
      if (status === "paid") group.verified++;
      universities.set(keyFor(university), group);
    }
    if (!city) missingCity++;
    else {
      const group = cities.get(keyFor(city)) ?? { name: city, registrations: 0 };
      group.registrations++;
      cities.set(keyFor(city), group);
    }
    if (getTransportPreference(row.formData) === "Yes") {
      const source = university ? "university" : city ? "city" : "unspecified";
      const name = university || city || "No university or city";
      const key = `${source}:${keyFor(name)}`;
      const group = transportGroups.get(key) ?? { name, source, hnc: 0, ugx: 0, registrations: 0 };
      group.registrations++;
      if (event === "hack-n-connect") group.hnc++;
      else group.ugx++;
      transportGroups.set(key, group);
    }
  }
  const total = eventCounts["hack-n-connect"] + eventCounts.ugx;
  const rank = <T extends { registrations: number; name: string }>(groups: T[]) => groups.sort((a, b) => b.registrations - a.registrations || a.name.localeCompare(b.name)).slice(0, 5);
  return {
    total, uniquePeople: people.size, eventCounts, gender, payment, transport, socials, hncTypes, ugxGames,
    proofs, ambassadorVerified, awaitingNetronix, cash, cashPending,
    paymentTracking: {
      paid: paidRegistrations,
      pending: paymentStages.screenshotPending + paymentStages.noScreenshotPending,
      uniquePaidPeople: paidPeople.size,
      stages: paymentStages,
    },
    withAmbassador, withoutAmbassador: total - withAmbassador, unlinkedReferrals,
    missingUniversity, missingCity,
    activeAmbassadors: referrals.size,
    topAmbassadors: rank([...referrals.values()].map(({ people, ...group }) => ({ ...group, uniquePeople: people.size }))),
    universityCount: universities.size, topUniversities: rank([...universities.values()]),
    topCities: rank([...cities.values()]), topTransport: rank([...transportGroups.values()]),
    transportGroupCount: transportGroups.size,
  };
}

export function summarizeExecutiveRegistrations(registrations: ExecutiveInput[], ambassadors: Ambassador[]) {
  const rows = registrations.filter((row) => isExecutiveEvent(row.event.slug));
  const views = (group: ExecutiveInput[], scope: ExecutiveScope) => {
    const scoped = scope === "active" ? group.filter((row) => !row.paymentDisposition) : group;
    return {
      all: summarize(scoped, ambassadors),
      "hack-n-connect": summarize(scoped.filter((row) => row.event.slug === "hack-n-connect"), ambassadors),
      ugx: summarize(scoped.filter((row) => row.event.slug === "ugx"), ambassadors),
    };
  };
  const scopesFor = (group: ExecutiveInput[]) => ({ active: views(group, "active"), all: views(group, "all") });
  // Precompute the small aggregate groups so changing a filter needs no network request.
  const withAmbassador = rows.filter((row) => hasSubmittedAmbassador(row.ambassador, row.formData));
  const withoutAmbassador = rows.filter((row) => !hasSubmittedAmbassador(row.ambassador, row.formData));
  return {
    generatedAt: new Date().toISOString(),
    scopes: scopesFor(rows),
    ambassadorGroups: { with: scopesFor(withAmbassador), without: scopesFor(withoutAmbassador) },
  };
}
export type ExecutiveOverview = ReturnType<typeof summarizeExecutiveRegistrations>;
export type ExecutiveStats = ExecutiveOverview["scopes"]["active"]["all"];
