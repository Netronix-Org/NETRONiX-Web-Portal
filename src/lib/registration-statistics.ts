/** Keep dashboard counts aligned with the submissions' assignment and gender filters. */
export const EMPTY_AMBASSADOR_VALUES = [
  "", "-", "--", "n/a", "na", "none", "no", "nil", "null", "no ambassador", "not applicable",
];

export function submittedAmbassadorCode(formData: unknown): string | null {
  if (!formData || typeof formData !== "object" || !("ambassadorCode" in formData)) return null;
  const value = String(formData.ambassadorCode ?? "").trim();
  return /^[1-9][0-9]{3}$/.test(value) ? value : null;
}

export function hasSubmittedAmbassador(name: string | null, formData: unknown): boolean {
  return !EMPTY_AMBASSADOR_VALUES.includes((name ?? "").trim().toLowerCase()) || submittedAmbassadorCode(formData) !== null;
}

export function cnicGender(cnic: string | null): "Male" | "Female" | "Unspecified" {
  const digit = cnic?.slice(-1);
  return digit && /^[0-9]$/.test(digit) ? Number(digit) % 2 === 0 ? "Female" : "Male" : "Unspecified";
}
