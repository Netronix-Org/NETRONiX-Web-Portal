/** Run: node --conditions=react-server --import tsx scripts/verify-payment-review.mjs
 * Exercises real handlers using synthetic users/registrations in a rolled-back
 * transaction. Permission overrides are simulated only inside this process.
 */
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { prisma } from "../src/lib/prisma.ts";
import { PATCH } from "../src/app/api/participants/registrations/[id]/payment/route.ts";
import { PATCH as updateCash } from "../src/app/api/participants/registrations/[id]/payment/cash/route.ts";
import { POST as credentials } from "../src/app/api/admin/registrations/[id]/credentials/route.ts";
import { PATCH as editDetails } from "../src/app/api/admin/registrations/[id]/details/route.ts";
import { DELETE as deleteRegistration } from "../src/app/api/admin/registrations/route.ts";

const rollback = new Error("ROLL_BACK_PAYMENT_REVIEW_FIXTURES");
async function main() {
  const marker = randomUUID();
  let checks = 0;
  try {
    await prisma.$transaction(async (tx) => {
      const events = await tx.event.findMany({ where: { slug: { in: ["hack-n-connect", "ugx"] } }, select: { id: true, slug: true } });
      assert.equal(events.length, 2);
      const cookies = {};
      for (const role of ["ADMIN", "LIAISON", "MANAGER"]) {
        const user = await tx.adminUser.create({ data: {
          username: `review-${role}-${marker.slice(0, 8)}`, email: `review-${role}-${marker}@example.invalid`,
          passwordHash: "synthetic-session-fixture", displayName: "Synthetic payment reviewer", role,
        } });
        // A forged role claim must not override the actual database role.
        const token = await new SignJWT({ username: user.username, role: "ADMIN" })
          .setProtectedHeader({ alg: "HS256" }).setSubject(user.id).setExpirationTime("10m")
          .sign(new TextEncoder().encode(process.env.ADMIN_SESSION_SECRET));
        cookies[role] = `netronix_admin_session=${token}`;
      }
      const rows = await tx.registration.createManyAndReturn({ data: events.map((event) => ({
        eventId: event.id, fullName: "Synthetic payment review", email: `review-${marker}@example.invalid`,
        phone: "00000000000", cnic: `00000${String(randomInt(100000000)).padStart(8, "0")}`, skills: [],
      })), select: { id: true, eventId: true } });
      const originals = {
        transaction: prisma.$transaction,
        user: prisma.adminUser.findUnique,
        permissions: prisma.adminRolePermission.findMany,
      };
      let overrides = [];
      prisma.$transaction = (run) => run(tx);
      prisma.adminUser.findUnique = tx.adminUser.findUnique.bind(tx);
      prisma.adminRolePermission.findMany = async ({ where }) => overrides.filter((row) => row.role === where.role);
      const request = (id, cookie, body) => new NextRequest(`http://localhost/api/participants/registrations/${id}/payment`, {
        method: "PATCH", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body),
      });
      const change = (row, role, status, expectedProofPath = null) => PATCH(
        request(row.id, cookies[role], { status, expectedProofPath }), { params: Promise.resolve({ id: row.id }) },
      );
      const unchanged = async (row, action, expectedStatus) => {
        const before = await tx.registration.findUniqueOrThrow({ where: { id: row.id } });
        assert.equal((await action()).status, expectedStatus);
        assert.deepEqual(await tx.registration.findUniqueOrThrow({ where: { id: row.id } }), before);
        checks++;
      };
      try {
        for (const row of rows) {
          for (const status of ["paid", "rejected", "refunded", "pending"]) {
            const response = await change(row, "LIAISON", status);
            assert.equal(response.status, 200);
            assert.equal(response.headers.get("cache-control"), "private, no-store");
            const saved = (await response.json()).registration;
            assert.equal(saved.paymentPaid, status === "paid");
            assert.equal(saved.paymentDisposition, ["rejected", "refunded"].includes(status) ? status : null);
            checks++;
          }
          await unchanged(row, () => change(row, "MANAGER", "paid"), 403);
          await unchanged(row, () => PATCH(request(row.id, undefined, { status: "paid", expectedProofPath: null }), { params: Promise.resolve({ id: row.id }) }), 401);
          await unchanged(row, () => change(row, "LIAISON", "paid", "stale-proof.png"), 409);
          overrides = [{ role: "LIAISON", permission: "reviewPayments", enabled: false }];
          await unchanged(row, () => change(row, "LIAISON", "paid"), 403);
          overrides = [{ role: "LIAISON", permission: events.find((event) => event.id === row.eventId).slug === "ugx" ? "ugx" : "hnc", enabled: false }];
          await unchanged(row, () => change(row, "LIAISON", "paid"), 409);
          overrides = [{ role: "LIAISON", permission: "hnc", enabled: false }, { role: "LIAISON", permission: "ugx", enabled: false }];
          await unchanged(row, () => change(row, "LIAISON", "paid"), 403);
          overrides = [];
        }
        const row = rows[0];
        const context = { params: Promise.resolve({ id: row.id }) };
        const liaisonRequest = request(row.id, cookies.LIAISON, {});
        assert.equal((await credentials(liaisonRequest, context)).status, 403);
        assert.equal((await editDetails(liaisonRequest, context)).status, 403);
        assert.equal((await deleteRegistration(new NextRequest(`http://localhost/api/admin/registrations?id=${row.id}`, { method: "DELETE", headers: { Cookie: cookies.LIAISON } }))).status, 403);
        assert.equal((await updateCash(new NextRequest(`http://localhost/api/participants/registrations/${row.id}/payment/cash`, { method: "PATCH", headers: { Cookie: cookies.LIAISON, "X-Payment-Actor": "admin" } }), context)).status, 403);
        checks += 4;
        assert.equal((await change(row, "ADMIN", "paid")).status, 200);
        checks++;
      } finally {
        prisma.$transaction = originals.transaction;
        prisma.adminUser.findUnique = originals.user;
        prisma.adminRolePermission.findMany = originals.permissions;
      }
      throw rollback;
    }, { maxWait: 10000, timeout: 60000 });
  } catch (error) {
    if (error !== rollback) throw error;
  }
  assert.equal(await prisma.adminUser.count({ where: { email: { endsWith: `${marker}@example.invalid` } } }), 0);
  assert.equal(await prisma.registration.count({ where: { email: `review-${marker}@example.invalid` } }), 0);
  console.log(`PASS: ${checks} payment-review checks: liaison status changes for HNC/UGX, permission/event revocation, forged-role denial, stale proofs, and executive-only controls. All synthetic writes rolled back.`);
}
main().catch((error) => {
  console.error("Payment review verification failed.", error instanceof Error ? error.message : "");
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
  // Imported API handlers start a rate-limit cleanup interval; do not keep this
  // standalone verification process alive after the transaction and cleanup.
  process.exit(process.exitCode ?? 0);
});
