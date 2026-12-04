import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAmbassadorSession } from "@/lib/ambassador-session";
import { getAuthenticatedAdmin } from "@/lib/auth";
import { registrationPermission } from "@/lib/admin-permissions";
import { getAdminPermissions } from "@/lib/admin-permissions.server";
import { getParticipantEmail } from "@/lib/participant-session";
import { readPaymentImage, paymentStorageFetch, removePaymentProof } from "@/lib/payment-storage";
import { getPaymentStatus, PARTICIPANT_EVENT_SLUGS, PAYMENT_BUCKET, PAYMENT_IMAGE_TYPES, PAYMENT_STATUSES } from "@/lib/participants";
import { prisma } from "@/lib/prisma";
import { participantSelect } from "@/lib/admin-participant";
import { checkRateLimit } from "@/lib/rate-limit";
import { getAmbassadorCode } from "@/lib/validation/event-registration";

export const maxDuration = 45;
type Context = { params: Promise<{ id: string }> };
const event = { slug: { in: PARTICIPANT_EVENT_SLUGS } };
const pending = { paymentPaid: false, paymentDisposition: null } as const;
const privateHeaders = { "Cache-Control": "private, no-store" };
const notFound = () => NextResponse.json({ message: "Payment record not found." }, { status: 404 });

export async function GET(req: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const [email, ambassador, admin] = await Promise.all([
      getParticipantEmail(), getAmbassadorSession(), getAuthenticatedAdmin(req),
    ]);
    if (!email && !ambassador && !admin) return notFound();
    const registration = await prisma.registration.findFirst({
      where: { id, event },
      select: { email: true, formData: true, paymentProofPath: true, event: { select: { slug: true } } },
    });
    if (!registration?.paymentProofPath) return notFound();
    const ownsRegistration = email === registration.email.toLowerCase();
    const referred = ambassador && getAmbassadorCode(registration.formData) === String(ambassador.code);
    if (!ownsRegistration && !referred) {
      if (!admin) return notFound();
      const permissions = await getAdminPermissions(admin.role);
      if (!permissions.paymentScreenshots || !permissions[registrationPermission(registration.event.slug)]) return notFound();
    }

    const response = await paymentStorageFetch(`object/authenticated/${PAYMENT_BUCKET}/${registration.paymentProofPath}`);
    const type = response.headers.get("content-type") ?? "";
    if (response.status === 404) return notFound();
    if (!response.ok || !PAYMENT_IMAGE_TYPES.includes(type)) throw new Error("Storage response unavailable");
    const extension = type === "image/jpeg" ? "jpg" : type.split("/")[1];
    const download = req.nextUrl.searchParams.get("download") === "1";
    return new NextResponse(response.body, {
      headers: {
        ...privateHeaders,
        "Content-Type": type,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Content-Disposition": download ? `attachment; filename="payment-screenshot.${extension}"` : "inline",
      },
    });
  } catch {
    return NextResponse.json({ message: "Couldn't load the screenshot. Try again." }, { status: 503 });
  }
}

export async function POST(req: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const actor = req.headers.get("X-Payment-Actor") ?? "participant";
    if (actor !== "participant" && actor !== "ambassador") {
      return NextResponse.json({ message: "Invalid upload request." }, { status: 400 });
    }
    const email = actor === "participant" ? await getParticipantEmail() : null;
    const ambassador = actor === "ambassador" ? await getAmbassadorSession() : null;
    if (!email && !ambassador) return NextResponse.json({ message: "Sign in to upload a screenshot." }, { status: 401 });
    const owner = ambassador
      ? { id, event, formData: { path: ["ambassadorCode"], equals: String(ambassador.code) } }
      : { id, email: { equals: email!, mode: "insensitive" as const }, event };
    const registration = await prisma.registration.findFirst({
      where: owner,
      select: { paymentPaid: true, paymentDisposition: true, paymentProofPath: true },
    });
    if (!registration) return notFound();
    if (getPaymentStatus(registration) !== "pending") {
      return NextResponse.json({ message: "NETRONiX has already reviewed this payment." }, { status: 409 });
    }

    const limit = checkRateLimit(ambassador ? `ambassador-proof:${ambassador.code}` : `participant-proof:${email}`, {
      limit: ambassador ? 60 : 12, windowMs: 60 * 60 * 1000,
    });
    if (!limit.allowed) return NextResponse.json({ message: "Too many uploads. Try again later." }, { status: 429 });
    const image = await readPaymentImage(req);
    if (!image) return NextResponse.json({ message: "Choose a PNG, JPEG or WebP screenshot up to 3 MB." }, { status: 400 });

    const path = `${id}/${randomUUID()}.${image.extension}`;
    const upload = await paymentStorageFetch(`object/${PAYMENT_BUCKET}/${path}`, {
      method: "POST",
      headers: { "Content-Type": image.type, "Cache-Control": "no-store" },
      body: image.bytes,
    });
    if (!upload.ok) throw new Error("Storage upload failed");

    let updated: { count: number };
    try {
      updated = await prisma.registration.updateMany({
        where: { ...owner, ...pending, paymentProofPath: registration.paymentProofPath },
        data: { paymentProofPath: path, ambassadorVerifiedAt: null },
      });
    } catch (error) {
      // A lost database response may have committed the update. Check before deleting the object.
      const saved = await prisma.registration.findFirst({ where: owner, select: { paymentProofPath: true } });
      if (saved?.paymentProofPath !== path) {
        await removePaymentProof(path);
        throw error;
      }
      updated = { count: 1 };
    }
    if (updated.count === 0) {
      await removePaymentProof(path);
      return NextResponse.json({ message: "The payment record changed. Refresh the page and try again." }, { status: 409 });
    }
    if (registration.paymentProofPath) await removePaymentProof(registration.paymentProofPath);
    return NextResponse.json({ uploaded: true }, { headers: privateHeaders });
  } catch {
    return NextResponse.json({ message: "Couldn't save the screenshot. Try again." }, { status: 503 });
  }
}

const ProofRemoval = z.object({ expectedProofPath: z.string().min(1).max(120) });

export async function DELETE(req: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const email = await getParticipantEmail();
    if (!email) return NextResponse.json({ message: "Sign in to remove a screenshot." }, { status: 401 });
    const parsed = ProofRemoval.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ message: "Invalid screenshot removal request." }, { status: 400 });

    const owner = { id, email: { equals: email, mode: "insensitive" as const }, event };
    const registration = await prisma.registration.findFirst({
      where: owner,
      select: { paymentPaid: true, paymentDisposition: true, paymentProofPath: true },
    });
    if (!registration) return notFound();
    if (getPaymentStatus(registration) !== "pending") {
      return NextResponse.json({ message: "NETRONiX has already reviewed this payment." }, { status: 409 });
    }
    if (!registration.paymentProofPath) return new NextResponse(null, { status: 204, headers: privateHeaders });

    const { expectedProofPath } = parsed.data;
    const removed = await prisma.registration.updateMany({
      where: { ...owner, ...pending, paymentProofPath: expectedProofPath },
      data: { paymentProofPath: null, ambassadorVerifiedAt: null },
    });
    if (!removed.count) {
      return NextResponse.json({ message: "The payment record changed. Refresh the page and try again." }, { status: 409 });
    }
    await removePaymentProof(expectedProofPath);
    return new NextResponse(null, { status: 204, headers: privateHeaders });
  } catch {
    return NextResponse.json({ message: "Couldn't remove the screenshot. Try again." }, { status: 503 });
  }
}

export async function PUT(req: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const ambassador = await getAmbassadorSession();
    if (!ambassador) return NextResponse.json({ message: "Sign in as an ambassador to verify a screenshot." }, { status: 401 });
    const parsed = ProofRemoval.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ message: "A payment screenshot is required." }, { status: 400 });

    const referral = { id, event, formData: { path: ["ambassadorCode"], equals: String(ambassador.code) } };
    const currentProof = { ...referral, ...pending, paymentProofPath: parsed.data.expectedProofPath };
    const updated = await prisma.registration.updateMany({
      where: { ...currentProof, ambassadorVerifiedAt: null },
      data: { ambassadorVerifiedAt: new Date() },
    });
    if (!updated.count) {
      const registration = await prisma.registration.findFirst({
        where: referral,
        select: { paymentPaid: true, paymentDisposition: true, paymentProofPath: true, ambassadorVerifiedAt: true },
      });
      if (!registration) return notFound();
      if (getPaymentStatus(registration) !== "pending" || registration.paymentProofPath !== parsed.data.expectedProofPath || !registration.ambassadorVerifiedAt) {
        return NextResponse.json({ message: "The payment record changed. Refresh the page and try again." }, { status: 409 });
      }
    }
    return new NextResponse(null, { status: 204, headers: privateHeaders });
  } catch {
    return NextResponse.json({ message: "Couldn't verify the screenshot. Try again." }, { status: 503 });
  }
}

const ExpectedProofPath = z.object({ expectedProofPath: z.string().max(120).nullable() });
const PaymentUpdate = z.union([
  ExpectedProofPath.extend({ status: z.enum(PAYMENT_STATUSES) }),
  ExpectedProofPath.extend({ paid: z.boolean() }),
]);

export async function PATCH(req: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const admin = await getAuthenticatedAdmin(req);
    if (!admin) return NextResponse.json({ message: "Sign in to review payments." }, { status: 401 });
    const permissions = await getAdminPermissions(admin.role);
    if (!permissions.reviewPayments) return NextResponse.json({ message: "You don't have access to review participant payments." }, { status: 403 });
    const permittedSlugs = PARTICIPANT_EVENT_SLUGS.filter((slug) => permissions[registrationPermission(slug)]);
    if (!permittedSlugs.length) return NextResponse.json({ message: "You don't have access to these registrations." }, { status: 403 });
    const parsed = PaymentUpdate.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ message: "Invalid payment status update." }, { status: 400 });
    const status = "status" in parsed.data ? parsed.data.status : parsed.data.paid ? "paid" : "pending";
    const paid = status === "paid";
    const registration = await prisma.$transaction(async (tx) => {
      const result = await tx.registration.updateMany({
        where: { id, event: { slug: { in: permittedSlugs } }, paymentProofPath: parsed.data.expectedProofPath },
        data: { paymentPaid: paid, paymentDisposition: status === "refunded" || status === "rejected" ? status : null },
      });
      return result.count ? tx.registration.findUniqueOrThrow({ where: { id }, select: participantSelect }) : null;
    });
    if (!registration) return NextResponse.json({ message: "The payment record changed. Refresh the list and try again." }, { status: 409 });
    return NextResponse.json({ paid, status, registration }, { headers: privateHeaders });
  } catch {
    return NextResponse.json({ message: "Couldn't update the payment status." }, { status: 503 });
  }
}
