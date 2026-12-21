const grouped = new Intl.NumberFormat()

/** 1234 -> "1,234", exactly as toLocaleString() writes it, without building a formatter on every counted frame. */
export function groupDigits(amount: number): string {
  return grouped.format(amount)
}
