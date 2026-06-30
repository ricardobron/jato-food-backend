export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '';

  const digits = phone.trim();
  if (digits.length <= 2) return digits;

  const start = digits.slice(0, 2);

  if (digits.length <= 5) {
    return start + '•'.repeat(digits.length - 2);
  }

  const end = digits.slice(-3);
  const middleCount = digits.length - 5;

  return start + '•'.repeat(middleCount) + end;
}
