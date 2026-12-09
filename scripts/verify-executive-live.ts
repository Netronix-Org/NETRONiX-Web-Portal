/** Read-only comparison of dashboard aggregates with submissions filter queries.
 * Run: node --import tsx scripts/verify-executive-live.ts
 */
import assert from "node:assert/strict";
import type { Prisma } from "@prisma/client";
import { summarizeExecutiveRegistrations, type ExecutiveStats } from "../src/lib/admin-executive";
import { registrationRosterQuery } from "../src/lib/admin-roster-query";
import { AMBASSADOR_CAMPAIGN } from "../src/lib/ambassadors";
import { prisma } from "../src/lib/prisma";

async function main() {
  const [registrations, ambassadors, events] = await Promise.all([
    prisma.registration.findMany({ where: { event: { slug: { in: ["hack-n-connect", "ugx"] } } }, select: {
      id: true, cnic: true, email: true, city: true, university: true, ambassador: true, formData: true,
      paymentPaid: true, paymentDisposition: true, ambassadorVerifiedAt: true, paymentProofPath: true, event: { select: { slug: true } },
    } }),
    prisma.ambassadorApplication.findMany({ where: { campaign: AMBASSADOR_CAMPAIGN.id }, select: { code: true, fullName: true } }),
    prisma.event.findMany({ where: { slug: { in: ["hack-n-connect", "ugx"] } }, select: { id: true, slug: true } }),
  ]);
  const overview = summarizeExecutiveRegistrations(registrations, ambassadors);
  let checks = 0;
  for (const event of events) {
    if (event.slug !== "hack-n-connect" && event.slug !== "ugx") continue;
    for (const scope of ["active", "all"] as const) {
      const stats: ExecutiveStats = overview.scopes[scope][event.slug];
      const cases: [Record<string, string>, number][] = [
        [{}, stats.total], [{ gender: "male" }, stats.gender.Male], [{ gender: "female" }, stats.gender.Female],
        [{ proof: "uploaded" }, stats.proofs], [{ proof: "missing" }, stats.total - stats.proofs],
        [{ ambassadorStatus: "with" }, stats.withAmbassador], [{ ambassadorStatus: "without" }, stats.withoutAmbassador],
        [{ paymentMethod: "cash" }, stats.cash], [{ ambassadorVerification: "verified" }, stats.ambassadorVerified],
        [{ payment: "paid" }, stats.payment.paid], [{ payment: "pending" }, stats.payment.pending],
        [{ payment: "refunded" }, stats.payment.refunded], [{ payment: "rejected" }, stats.payment.rejected],
        [{ transport: "yes" }, stats.transport.Yes], [{ transport: "no" }, stats.transport.No],
        ...(event.slug === "hack-n-connect" ? [
          [{ choice: "Participant" }, stats.hncTypes.Participant], [{ choice: "Observer" }, stats.hncTypes.Observer],
          [{ socials: "Yes" }, stats.socials.Yes], [{ socials: "No" }, stats.socials.No],
        ] as [Record<string, string>, number][] : [
          [{ choice: "FC26" }, stats.ugxGames.FC26], [{ choice: "Tekken 8" }, stats.ugxGames["Tekken 8"]],
        ] as [Record<string, string>, number][]),
      ];
      const proofPresent: Prisma.RegistrationWhereInput = { AND: [{ paymentProofPath: { not: null } }, { paymentProofPath: { not: "" } }] };
      const proofMissing: Prisma.RegistrationWhereInput = { OR: [{ paymentProofPath: null }, { paymentProofPath: "" }] };
      const paidWhere: Prisma.RegistrationWhereInput = { eventId: event.id, paymentDisposition: null, OR: [{ paymentPaid: true }, { AND: [proofPresent, { ambassadorVerifiedAt: { not: null } }] }] };
      const paidRows = await prisma.registration.findMany({ where: paidWhere, select: { id: true, cnic: true, email: true } });
      assert.equal(paidRows.length, stats.paymentTracking.paid, `${scope} ${event.slug}: paid union`); checks++;
      const uniquePaidPeople = new Set(paidRows.map((row) => {
        const cnic = row.cnic?.replace(/[^0-9]/g, "");
        return cnic?.length === 13 ? `cnic:${cnic}` : row.email.trim() ? `email:${row.email.trim().toLowerCase()}` : `id:${row.id}`;
      })).size;
      assert.equal(uniquePaidPeople, stats.paymentTracking.uniquePaidPeople, `${scope} ${event.slug}: unique paid people`); checks++;
      for (const assignment of ["with", "without"] as const) {
        const group: ExecutiveStats = overview.ambassadorGroups[assignment][scope][event.slug];
        const { where: assignmentWhere } = await registrationRosterQuery(event.id, event.slug, new URLSearchParams({ ambassadorStatus: assignment }));
        const scopeWhere: Prisma.RegistrationWhereInput = scope === "active" ? { paymentDisposition: null } : {};
        assert.equal(await prisma.registration.count({ where: { AND: [assignmentWhere, scopeWhere] } }), group.total, `${scope} ${event.slug}: ${assignment} ambassador total`); checks++;
        assert.equal(await prisma.registration.count({ where: { AND: [assignmentWhere, paidWhere] } }), group.paymentTracking.paid, `${scope} ${event.slug}: ${assignment} ambassador paid`); checks++;
      }
      const stageCases: [Prisma.RegistrationWhereInput, number][] = [
        [{ AND: [proofPresent, { paymentPaid: false, ambassadorVerifiedAt: null }] }, stats.paymentTracking.stages.screenshotPending],
        [{ AND: [proofPresent, { paymentPaid: false, ambassadorVerifiedAt: { not: null } }] }, stats.paymentTracking.stages.ambassadorPaid],
        [{ AND: [proofPresent, { paymentPaid: true, ambassadorVerifiedAt: { not: null } }] }, stats.paymentTracking.stages.fullyVerified],
        [{ AND: [proofPresent, { paymentPaid: true, ambassadorVerifiedAt: null }] }, stats.paymentTracking.stages.netronixScreenshot],
        [{ AND: [proofMissing, { paymentPaid: true }] }, stats.paymentTracking.stages.netronixNoScreenshot],
        [{ AND: [proofMissing, { paymentPaid: false }] }, stats.paymentTracking.stages.noScreenshotPending],
      ];
      await Promise.all(stageCases.map(async ([where, expected]) => {
        assert.equal(await prisma.registration.count({ where: { AND: [{ eventId: event.id, paymentDisposition: null }, where] } }), expected, `${scope} ${event.slug}: payment stage`);
        checks++;
      }));
      // Batches limit concurrent database reads; this script never writes records.
      for (let offset = 0; offset < cases.length; offset += 5) await Promise.all(cases.slice(offset, offset + 5).map(async ([filters, expected]) => {
        const { where } = await registrationRosterQuery(event.id, event.slug, new URLSearchParams(filters));
        const actual = await prisma.registration.count({ where: { AND: [where, ...(scope === "active" ? [{ paymentDisposition: null }] : [])] } });
        assert.equal(actual, expected, `${scope} ${event.slug}: ${JSON.stringify(filters)}`);
        checks++;
      }));
    }
  }
  for (const scope of ["active", "all"] as const) {
    const stats = overview.scopes[scope];
    assert.equal(stats.all.total, stats["hack-n-connect"].total + stats.ugx.total);
    checks++;
  }
  const tracking = overview.scopes.active.all.paymentTracking;
  console.log(JSON.stringify({ activePaymentTracking: tracking }));
  console.log(`PASS: ${checks} read-only checks against live submissions filters. Active registrations: ${overview.scopes.active.all.total}; all registrations: ${overview.scopes.all.all.total}.`);
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "Live dashboard verification failed."); process.exitCode = 1; }).finally(() => prisma.$disconnect());
