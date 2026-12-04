import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/auth";
import { registrationPermission } from "@/lib/admin-permissions";
import { hasAdminPermission } from "@/lib/admin-permissions.server";
import { csvCell } from "@/lib/csv";
import { registrationExportColumns, selectedExportColumns } from "@/lib/registration-export-columns";
import { getPaidInCash, getPaymentStatus, PAYMENT_LABELS } from "@/lib/participants";
import { registrationAmbassadorNames, registrationRosterQuery } from "@/lib/admin-roster-query";
import { skillLabel, isHncOrUgx } from "@/lib/events";
import { getAmbassadorCode, getHncChoices, getUgxGame, getTransportPreference } from "@/lib/validation/event-registration";
import {
  isVolunteerFormData,
  SKILL_RATING_CATEGORIES,
} from "@/lib/validation/volunteer-registration";
import { SCORE_METRICS, computeTotal } from "@/lib/validation/interview-score";
import type { InterviewScore, Registration } from "@prisma/client";

type RegistrationWithScore = Registration & { interviewScore: InterviewScore | null };

/**
 * GET /api/admin/registrations/export?eventId=...
 *
 * Downloads one event's submissions as CSV — the handoff format for
 * attendance sheets and mailing lists.
 */

function toCsvRow(reg: RegistrationWithScore): unknown[] {
  const volunteerData = isVolunteerFormData(reg.formData) ? reg.formData : null;
  const score = reg.interviewScore;

  return [
    reg.createdAt.toISOString(),
    reg.isPreRegistration ? "Pre-Registration" : "Regular",
    reg.fullName,
    reg.registrationNumber,
    reg.batch,
    reg.email,
    reg.phone,
    reg.hostel,
    reg.skills.map(skillLabel).join("; "),
    reg.otherSkill,
    reg.aboutNetronix,
    volunteerData?.faculty ?? "",
    volunteerData?.weaknesses ?? "",
    volunteerData?.strengths ?? "",
    volunteerData?.whyApply ?? "",
    volunteerData?.regret ?? "",
    volunteerData
      ? volunteerData.otherSociety
        ? volunteerData.otherSocietyList || "Yes"
        : "No"
      : "",
    ...SKILL_RATING_CATEGORIES.map((c) => volunteerData?.skillRatings[c.key] ?? ""),
    score?.remarks ?? "",
    ...SCORE_METRICS.map((m) => score?.[m.key] ?? ""),
    computeTotal(score) ?? "",
    reg.status,
    reg.adminNotes,
  ];
}

export async function GET(req: NextRequest) {
  const session = await requireSession();
  if (!session) {
    return NextResponse.json({ message: "Not authenticated" }, { status: 401 });
  }

  const eventId = req.nextUrl.searchParams.get("eventId");
  if (!eventId) {
    return NextResponse.json({ message: "eventId is required" }, { status: 400 });
  }

  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { slug: true },
  });

  if (!event) {
    return NextResponse.json({ message: "Event not found" }, { status: 404 });
  }
  if (!await hasAdminPermission(session.role, registrationPermission(event.slug))) {
    return NextResponse.json({ message: "You don’t have access to these registrations." }, { status: 403 });
  }

  const availableColumns = registrationExportColumns(event.slug);
  const columns = selectedExportColumns(availableColumns, req.nextUrl.searchParams);
  if (!columns) return NextResponse.json({ message: "Select valid, unique export columns." }, { status: 400 });
  const indices = columns.map((column) => availableColumns.indexOf(column));
  const encodeRow = (values: unknown[]) => indices.map((index) => csvCell(values[index])).join(",");

  const { where, orderBy } = await registrationRosterQuery(eventId, event.slug, req.nextUrl.searchParams);
  const registrations = await prisma.registration.findMany({
    where,
    orderBy,
    include: { interviewScore: true },
  });

  const isUgx = event.slug === "ugx";
  const ambassadorNames = isHncOrUgx(event.slug) ? await registrationAmbassadorNames(registrations) : {};
  const rows = registrations.map((reg) => {
    if (!isHncOrUgx(event.slug)) return toCsvRow(reg);
    const { registrationType, socials } = getHncChoices(reg.formData);
    const code = getAmbassadorCode(reg.formData);
    return [
      reg.createdAt.toISOString(), reg.isPreRegistration ? "Pre-Registration" : "Regular",
      reg.fullName, reg.phone, reg.email, reg.cnic, reg.city,
      ambassadorNames[Number(code)] ?? reg.ambassador, code, reg.university,
      getTransportPreference(reg.formData),
      ...(isUgx ? [getUgxGame(reg.formData)] : [registrationType, socials]),
      PAYMENT_LABELS[getPaymentStatus(reg)], getPaidInCash(reg.formData) ? "Yes" : "No",
      reg.paymentProofPath ? "Uploaded" : "Not uploaded", reg.ambassadorVerifiedAt?.toISOString(), reg.adminNotes,
    ];
  });
  const csv = [columns.map(csvCell).join(","), ...rows.map(encodeRow)].join("\r\n");

  // BOM so Excel opens UTF-8 names correctly.
  const filename = `netronix-${event.slug}-registrations.csv`;

  return new NextResponse("\uFEFF" + csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
