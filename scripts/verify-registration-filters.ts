/** Run with pnpm exec tsx scripts/verify-registration-filters.ts.
 * Uses an isolated synthetic event inside a transaction that always rolls back.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { registrationRosterQuery } from "../src/lib/admin-roster-query";
import { prisma } from "../src/lib/prisma";

async function main() {
  const slug = `synthetic-roster-filters-${randomUUID()}`;
  const rollback = new Error("Rollback synthetic filter fixtures");
  const cases = [
    { ambassador: "Legacy ambassador", formData: Prisma.DbNull, assigned: true },
    { ambassador: null, formData: { ambassadorCode: "1000" }, assigned: true },
    { ambassador: null, formData: { ambassadorCode: 1001 }, assigned: true },
    { ambassador: " N/A ", formData: {}, assigned: false },
    { ambassador: null, formData: { ambassadorCode: null }, assigned: false },
    { ambassador: "none", formData: { ambassadorCode: "1002" }, assigned: true },
    { ambassador: "  Another ambassador  ", formData: {}, assigned: true },
    { ambassador: null, formData: { transport: "yes" }, assigned: false },
    { ambassador: null, formData: { ambassadorCode: "0000" }, assigned: false },
    { ambassador: "none", formData: Prisma.JsonNull, assigned: false },
    { ambassador: "   ", formData: { ambassadorCode: "" }, assigned: false },
    { ambassador: null, formData: { ambassadorCode: "invalid" }, assigned: false },
    { ambassador: "No ambassador", formData: Prisma.DbNull, assigned: false },
  ];
  let checks = 0;
  try {
    await prisma.$transaction(async (tx) => {
      const event = await tx.event.create({ data: { slug, title: "Synthetic roster filter verification" } });
      const fixtures = await tx.registration.createManyAndReturn({
        data: cases.map((test, index) => ({
          eventId: event.id, fullName: `Synthetic filter ${index}`,
          email: `roster-filter-${index}@example.invalid`, phone: "00000000000", skills: [],
          cnic: index === 12 ? null : `00000000000${String(index).padStart(2, "0")}`,
          registrationNumber: index === 12 ? "synthetic-no-cnic" : null,
          university: "Synthetic University", ambassador: test.ambassador, formData: test.formData,
        })),
        select: { id: true, fullName: true, cnic: true },
      });
      const assignedIds = new Set(fixtures.filter((row) => cases[Number(row.fullName.split(" ").at(-1))].assigned).map((row) => row.id));
      const queryRaw = prisma.$queryRaw;
      // Run the helper's raw SELECT on the same transaction so it can see fixtures.
      prisma.$queryRaw = tx.$queryRaw.bind(tx);
      try {
        for (const eventSlug of ["hack-n-connect", "ugx"]) {
          for (const gender of ["", "male", "female"]) {
            for (const ambassadorStatus of ["", "with", "without"]) {
              const params = new URLSearchParams({ gender, ambassadorStatus });
              const query = await registrationRosterQuery(event.id, eventSlug, params);
              const actual = await tx.registration.findMany({ ...query, select: { id: true } });
              const expected = fixtures.filter((row) => {
                if (gender && (!row.cnic || Number(row.cnic.at(-1)) % 2 !== (gender === "female" ? 0 : 1))) return false;
                return !ambassadorStatus || assignedIds.has(row.id) === (ambassadorStatus === "with");
              });
              assert.deepEqual(actual.map((row) => row.id).sort(), expected.map((row) => row.id).sort(), `${eventSlug}: ${params}`);
              checks++;
            }
          }
        }
        const combined = await registrationRosterQuery(event.id, "hack-n-connect", new URLSearchParams({
          gender: "male", ambassadorStatus: "without", transport: "yes", university: "Synthetic University",
        }));
        const matching = await tx.registration.findMany({ ...combined, select: { fullName: true } });
        assert.deepEqual(matching, [{ fullName: "Synthetic filter 7" }]);
        checks++;
        // Unknown filter values do not narrow or escape the event scope.
        const unknown = await registrationRosterQuery(event.id, "ugx", new URLSearchParams({ gender: "invalid", ambassadorStatus: "invalid" }));
        assert.equal(await tx.registration.count({ where: unknown.where }), fixtures.length);
        checks++;
      } finally {
        prisma.$queryRaw = queryRaw;
      }
      throw rollback;
    }, { maxWait: 10000, timeout: 60000 });
  } catch (error) {
    if (error !== rollback) throw error;
  }
  assert.equal(await prisma.event.findUnique({ where: { slug } }), null);
  console.log(`PASS: ${checks} filter checks across HNC/UGX, all final digits, name/code-only referrals, placeholders, SQL/JSON nulls, missing CNIC, and combined filters. Synthetic changes rolled back.`);
}

main().catch((error: unknown) => {
  console.error("Registration filter verification failed.", error instanceof Error ? error.message : "");
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
