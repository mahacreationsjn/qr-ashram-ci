const ADMISSION_NUMBER_PATTERN = /^([A-Z]+)-(\d{4})-(\d+)$/;

function currentAdmissionYear(date = new Date()): string {
  return String(date.getFullYear());
}

export function deriveNextAdmissionNumber(
  existingNumbers: string[],
  fallbackYear = currentAdmissionYear()
): string {
  let hasMatch = false;
  let nextPrefix = "ADM";
  let nextYear = fallbackYear;
  let nextSequence = 1;
  let sequenceWidth = 3;

  for (const rawNumber of existingNumbers) {
    const normalized = rawNumber.trim().toUpperCase();
    const match = normalized.match(ADMISSION_NUMBER_PATTERN);

    if (!match) {
      continue;
    }

    const [, prefix, year, sequenceText] = match;
    const sequence = Number.parseInt(sequenceText, 10);

    if (!Number.isFinite(sequence)) {
      continue;
    }

    const isNewerYear = year > nextYear;
    const isSameYearHigherSequence = year === nextYear && sequence >= nextSequence - 1;

    if (hasMatch && !isNewerYear && !isSameYearHigherSequence) {
      continue;
    }

    hasMatch = true;
    nextPrefix = prefix;
    nextYear = year;
    nextSequence = sequence + 1;
    sequenceWidth = Math.max(3, sequenceText.length);
  }

  return `${nextPrefix}-${nextYear}-${String(nextSequence).padStart(sequenceWidth, "0")}`;
}
