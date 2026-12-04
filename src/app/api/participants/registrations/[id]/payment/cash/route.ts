import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAmbassadorSession } from "@/lib/ambassador-session";
import { getAuthenticatedAdmin } from "@/lib/auth";
import { participantSelect } from "@/lib/admin-participant";
import { getPaidInCash, getPaymentStatus, PARTICIPANT_EVENT_SLUGS } from "@/lib/participants";
import { prisma } from "@/lib/prisma";

const CashUpdate = z.object({ paidInCash: z.boolean(), updatedAt: z.iso.datetime() }).strict();
const headers = { "Cache-Control": "private, no-store" };

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const actor = req.headers.get("X-Payment-Actor");
    if (actor !== "admin" && actor !== "ambassador") {
      return NextResponse.json({ message: "Only system admins and ambassadors can record cash payments." }, { status: 403 });
    }
    const admin = actor === "admin" ? await getAuthenticatedAdmin(req) : null;
    const ambassador = actor === "ambassador" ? await getAmbassadorSession() : null;
    if (!admin && !ambassador) return NextResponse.json({ message: "Sign in to record a cash payment." }, { status: 401 });
    if (admin && admin.role !== "ADMIN") return NextResponse.json({ message: "System admin access required." }, { status: 403 });
    const parsed = CashUpdate.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ message: "Invalid cash payment update. Refresh and try again." }, { status: 400 });

    const owner = {
      id, event: { slug: { in: PARTICIPANT_EVENT_SLUGS } },
      ...(ambassador ? { formData: { path: ["ambassadorCode"], equals: String(ambassador.code) } } : {}),
    };
    const result = await prisma.$transaction(async (tx) => {
      const row = await tx.registration.findFirst({ where: owner, select: participantSelect });
      if (!row) return { error: "Payment record not found.", status: 404 } as const;
      if (row.updatedAt.toISOString() !== parsed.data.updatedAt) {
        return { error: "The payment record changed. Refresh and try again.", status: 409 } as const;
      }
      if (ambassador && getPaymentStatus(row) !== "pending") {
        return { error: "NETRONiX has already reviewed this payment.", status: 409 } as const;
      }
      if (getPaidInCash(row.formData) === parsed.data.paidInCash) return { row };
      const formData = row.formData && typeof row.formData === "object" && !Array.isArray(row.formData) ? { ...row.formData } : {};
      if (parsed.data.paidInCash) formData.paymentMethod = "cash";
      else delete formData.paymentMethod;
      const updated = await tx.registration.updateMany({
        where: { ...owner, updatedAt: row.updatedAt, ...(!admin ? { paymentPaid: false, paymentDisposition: null } : {}) },
        data: { formData, ambassadorVerifiedAt: null },
      });
      if (!updated.count) return { error: "The payment record changed. Refresh and try again.", status: 409 } as const;
      return { row: await tx.registration.findUniqueOrThrow({ where: { id }, select: participantSelect }) };
    });
    if ("error" in result) return NextResponse.json({ message: result.error }, { status: result.status });
    // Portal callers receive only their payment update; admin-only fields stay private.
    return NextResponse.json(admin ? { registration: result.row } : {
      paidInCash: getPaidInCash(result.row.formData), updatedAt: result.row.updatedAt,
    }, { headers });
  } catch {
    return NextResponse.json({ message: "Couldn't save the cash payment. Try again." }, { status: 503 });
  }
}
