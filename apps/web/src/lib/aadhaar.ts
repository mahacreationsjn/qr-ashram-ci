export function maskAadhaarLast4(last4: string | null | undefined): string | null {
  return last4?.length === 4 && /^\d{4}$/.test(last4) ? `XXXX XXXX ${last4}` : null;
}
