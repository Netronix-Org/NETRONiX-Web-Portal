/** Pure fixtures: no database writes. pnpm exec tsx scripts/verify-executive-overview.ts */
import assert from "node:assert/strict";
import { executivePaymentStage, summarizeExecutiveRegistrations, type ExecutiveInput } from "../src/lib/admin-executive";

const ambassadors = Array.from({ length: 9 }, (_, i) => ({ code: 1000 + i, fullName: `Ambassador ${i}` }));
const fixture = (i: number, override: Partial<ExecutiveInput> = {}): ExecutiveInput => ({
  id: `entry-${i}`, cnic: `0000000000${String(i).padStart(3, "0")}`, email: `person-${i}@example.invalid`,
  city: "Islamabad", university: "University A", ambassador: null, formData: {}, paymentPaid: false,
  paymentDisposition: null, ambassadorVerifiedAt: null, paymentProofPath: null,
  event: { slug: "hack-n-connect" }, ...override,
});
const rows = [
  fixture(1, { formData: { ambassadorCode: "1000", registrationType: "Observer", socials: "Yes", transport: "yes", paymentMethod: "cash" }, paymentProofPath: "private/a.png", ambassadorVerifiedAt: new Date() }),
  fixture(2, { ambassador: " ambassador 0 ", paymentPaid: true, formData: { registrationType: "Participant", socials: "No", transport: "no" } }),
  fixture(3, { paymentPaid: true, paymentDisposition: "rejected", formData: { ambassadorCode: "1001" }, ambassadorVerifiedAt: new Date() }),
  fixture(4, { paymentDisposition: "refunded", formData: { paymentMethod: "cash" } }),
  fixture(5, { cnic: null, event: { slug: "unrelated-event" } }),
  fixture(6, { cnic: null, email: " LEGACY@example.invalid ", ambassador: "N/A", paymentProofPath: "" }),
  fixture(7, { cnic: null, email: "legacy@example.invalid", event: { slug: "ugx" }, formData: { ambassadorCode: 1000, game: "FC26", transport: "yes" }, university: null }),
  fixture(8, { cnic: "0000000000001", event: { slug: "ugx" }, formData: { ambassadorCode: "1000", game: "Tekken 8", paymentMethod: "cash" }, paymentPaid: true }),
  fixture(9, { ambassador: "Unknown ambassador", formData: { ambassadorCode: "9999" }, university: " university a " }),
];
let checks = 0;
function eq(actual: unknown, expected: unknown, message: string) { assert.deepEqual(actual, expected, message); checks++; }
const data = summarizeExecutiveRegistrations(rows, ambassadors);
const active = data.scopes.active.all;
const all = data.scopes.all.all;
eq(active.total, 6, "Active excludes rejected/refunded and unrelated events");
eq(all.total, 8, "All scope includes rejected/refunded");
eq(active.uniquePeople, 4, "CNIC dedup across events, normalized email fallback");
eq(active.gender, { Male: 3, Female: 1, Unspecified: 2 }, "CNIC parity, including missing");
eq(active.payment, { pending: 4, paid: 2, refunded: 0, rejected: 0 }, "Active final statuses");
eq(all.payment, { pending: 4, paid: 2, refunded: 1, rejected: 1 }, "Disposition takes precedence over paid flag");
eq([active.proofs, active.ambassadorVerified, active.awaitingNetronix], [1, 1, 1], "Evidence and pending review counts");
eq([all.ambassadorVerified, all.awaitingNetronix], [2, 1], "Total ambassador verification distinct from awaiting review");
eq([active.cash, active.cashPending], [2, 1], "Cash is independent of NETRONiX verification");
eq([active.withAmbassador, active.withoutAmbassador, active.unlinkedReferrals], [5, 1, 1], "Name-only/numeric-code references and placeholder handling");
eq(active.topAmbassadors.map(({ code, registrations, uniquePeople }) => ({ code, registrations, uniquePeople })), [{ code: 1000, registrations: 4, uniquePeople: 3 }], "Only nonzero ambassadors, code and legacy exact-name attribution");
eq(active.topUniversities[0].registrations, 5, "Universities group case and whitespace variants");
eq(active.topTransport.map(({ source, registrations }) => ({ source, registrations })), [{ source: "city", registrations: 1 }, { source: "university", registrations: 1 }], "Transport uses university first, city fallback");
eq(active.hncTypes, { Participant: 1, Observer: 1, Unspecified: 2 }, "HNC-only observer/participant count");
eq(active.socials, { Yes: 1, No: 1, Unspecified: 2 }, "HNC-only socials count");
eq(active.ugxGames, { FC26: 1, "Tekken 8": 1, Unspecified: 0 }, "UGX-only game count");
for (const scope of Object.values(data.scopes)) for (const stats of Object.values(scope)) {
  eq(Object.values(stats.payment).reduce((a, b) => a + b, 0), stats.total, "Payment statuses partition the selected registrations");
  eq(Object.values(stats.gender).reduce((a, b) => a + b, 0), stats.total, "Gender groups partition selected registrations");
  eq(Object.values(stats.transport).reduce((a, b) => a + b, 0), stats.total, "Transport groups partition selected registrations");
  eq(stats.withAmbassador + stats.withoutAmbassador, stats.total, "Referral groups partition selected registrations");
  eq(Object.values(stats.hncTypes).reduce((a, b) => a + b, 0), stats.eventCounts["hack-n-connect"], "HNC denominator");
  eq(Object.values(stats.ugxGames).reduce((a, b) => a + b, 0), stats.eventCounts.ugx, "UGX denominator");
}
const many = Array.from({ length: 8 }, (_, i) => fixture(20 + i, { university: `University ${i}`, formData: { ambassadorCode: String(1000 + i) } }));
many.push(fixture(99, { university: "University 7", formData: { ambassadorCode: "1007" } }));
const ranked = summarizeExecutiveRegistrations(many, ambassadors).scopes.active.all;
eq(ranked.topAmbassadors.length, 5, "Top five ambassador cap");
eq(ranked.topUniversities.length, 5, "Top five university cap");
eq(ranked.topAmbassadors[0].code, 1007, "Ranked by actual registration volume");
eq(ranked.activeAmbassadors, 8, "Represented count excludes ambassador with zero entries");
const ambiguous = summarizeExecutiveRegistrations([fixture(1, { ambassador: "Same name" })], [{ code: 1000, fullName: "Same name" }, { code: 1001, fullName: "Same name" }]).scopes.active.all;
eq([ambiguous.topAmbassadors.length, ambiguous.unlinkedReferrals], [0, 1], "Ambiguous legacy referrals are not guessed");
const empty = summarizeExecutiveRegistrations([], ambassadors).scopes.active.all;
eq([empty.total, empty.uniquePeople, empty.topAmbassadors.length], [0, 0, 0], "Empty states");
const aliasRows = ["air", "Air university islamabad", "Nutech", "National University of Technology", "IST", "Institute of Space Technology", "COMSATS", "Comsats University Islamabad"].map((university, i) => fixture(100 + i, { university, formData: { transport: "yes" } }));
const aliases = summarizeExecutiveRegistrations(aliasRows, []).scopes.active.all;
eq(aliases.topUniversities.map(({ name, registrations }) => [name, registrations]), [["Air University", 2], ["Comsats Islamabad", 2], ["IST", 2], ["NUTECH", 2]], "Known university aliases grouped without altering records");
eq(aliases.topTransport.length, 4, "Pickup groups use the same canonical university names");
// All verification combinations, with and without cash, plus rejection/refund overrides.
for (const paymentDisposition of [null, "rejected", "refunded"] as const) {
  for (const proof of [false, true]) for (const ambassador of [false, true]) for (const netronix of [false, true]) for (const cash of [false, true]) {
    const row = fixture(200, { paymentDisposition, paymentPaid: netronix, paymentProofPath: proof ? "private/proof.png" : null, ambassadorVerifiedAt: ambassador ? new Date() : null, formData: cash ? { paymentMethod: "cash" } : {} });
    const expectedStage = paymentDisposition ?? (netronix ? !proof ? "netronixNoScreenshot" : ambassador ? "fullyVerified" : "netronixScreenshot" : !proof ? "noScreenshotPending" : ambassador ? "ambassadorPaid" : "screenshotPending");
    eq(executivePaymentStage(row), expectedStage, "Exclusive stage for every verification combination");
    const result = summarizeExecutiveRegistrations([row], []).scopes.all.all.paymentTracking;
    const paid = !paymentDisposition && (netronix || (proof && ambassador));
    eq(result.paid, Number(paid), "Paid is NETRONiX OR screenshot plus ambassador, never cash alone");
    eq(result.pending, Number(!paymentDisposition && !paid), "Screenshot alone and ambassador without screenshot remain pending");
    eq(Object.values(result.stages).reduce((a, b) => a + b, 0), 1, "Every registration belongs to exactly one stage");
  }
}
for (const scope of Object.values(data.scopes)) for (const stats of Object.values(scope)) {
  eq(Object.values(stats.paymentTracking.stages).reduce((a, b) => a + b, 0), stats.total, "Stages partition the selected registrations");
  eq(stats.paymentTracking.paid + stats.paymentTracking.pending + stats.payment.rejected + stats.payment.refunded, stats.total, "Paid, pending and excluded statuses partition the selection");
}
eq([active.paymentTracking.paid, active.paymentTracking.pending, active.paymentTracking.uniquePaidPeople], [3, 3, 2], "Paid totals combine verification paths and deduplicate people across events");
const duplicatePaid = summarizeExecutiveRegistrations([
  fixture(300, { paymentProofPath: "proof.png", ambassadorVerifiedAt: new Date(), paymentPaid: true }),
  fixture(301, { cnic: fixture(300).cnic, event: { slug: "ugx" }, paymentPaid: true }),
], []).scopes.active.all.paymentTracking;
eq([duplicatePaid.paid, duplicatePaid.uniquePaidPeople, duplicatePaid.stages.fullyVerified, duplicatePaid.stages.netronixNoScreenshot], [2, 1, 1, 1], "Both approvals count once per registration; same person in both events counts once as a person");
for (const scope of ["active", "all"] as const) for (const event of ["all", "hack-n-connect", "ugx"] as const) {
  const withAmbassador = data.ambassadorGroups.with[scope][event];
  const withoutAmbassador = data.ambassadorGroups.without[scope][event];
  const total = data.scopes[scope][event];
  eq(withAmbassador.total, total.withAmbassador, "With-ambassador filter agrees with assignment count");
  eq(withoutAmbassador.total, total.withoutAmbassador, "Without-ambassador filter agrees with assignment count");
  eq(withAmbassador.withoutAmbassador, 0, "With group contains no unassigned registrations");
  eq(withoutAmbassador.withAmbassador, 0, "Without group contains no referrals");
  eq(withAmbassador.paymentTracking.paid + withoutAmbassador.paymentTracking.paid, total.paymentTracking.paid, "Paid registrations partition by ambassador assignment");
  eq(withAmbassador.proofs + withoutAmbassador.proofs, total.proofs, "Screenshot counts respect ambassador selection");
  eq(withoutAmbassador.topAmbassadors, [], "No ambassador rankings for unassigned participants");
}
const json = JSON.stringify(data);
assert(!json.includes("@example.invalid") && !json.includes("private/a.png") && !json.includes("0000000000001") && !json.includes("entry-")); checks++;
console.log(`PASS: ${checks} executive statistics checks. Pure fixtures; no database writes.`);
