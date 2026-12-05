/**
 * A hostel's move-out notice in words: "7 days' notice", "1 month's notice".
 * `days` is the plain count; `months` wins when the hostel set it in months.
 */
export function noticePhrase(days: number, months = 0) {
  if (months > 0) return months === 1 ? "1 month's notice" : `${months} months' notice`;

  return `${days} days' notice`;
}
