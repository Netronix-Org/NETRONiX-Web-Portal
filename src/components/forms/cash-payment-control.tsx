"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Banknote, Check } from "lucide-react";
import type { AdminParticipant } from "@/lib/admin-participant";

export function CashPaymentControl({ id, paidInCash, updatedAt, mode, onSaved }: {
  id: string;
  paidInCash: boolean;
  updatedAt: string;
  mode: "admin" | "ambassador";
  onSaved?: (registration: AdminParticipant) => void;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState("");

  async function toggleCash() {
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/participants/registrations/${id}/payment/cash`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Payment-Actor": mode },
        body: JSON.stringify({ paidInCash: !paidInCash, updatedAt }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.message ?? "Couldn't save the cash payment. Try again.");
        return;
      }
      if (onSaved) onSaved(result.registration);
      else startRefresh(() => router.refresh());
    } catch {
      setError("Couldn't save the cash payment. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-2">
      <button type="button" aria-pressed={paidInCash} onClick={toggleCash} disabled={saving || refreshing}
        className="inline-flex min-h-11 items-center justify-center gap-2 justify-self-start rounded-lg border border-sky-300/30 bg-sky-300/10 px-3 text-sm font-medium text-sky-200 transition-colors hover:bg-sky-300/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 disabled:opacity-50">
        {paidInCash ? <Check size={16} aria-hidden="true" /> : <Banknote size={16} aria-hidden="true" />}
        {saving ? "Saving…" : paidInCash ? "Paid in cash" : "Record paid in cash"}
      </button>
      <p className="max-w-md text-xs text-[#B3B3B3]">{paidInCash ? "Selected. Click again to remove the cash record. " : ""}{mode === "ambassador" ? "NETRONiX will verify the payment separately." : "Payment verification is controlled by the payment status above."}</p>
      {error && <p role="alert" className="text-sm text-[#FF8B96]">{error}</p>}
    </div>
  );
}
