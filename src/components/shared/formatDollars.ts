const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatDollars(amount: number) {
  // Remove floating-point noise before formatting archived fractions of a cent.
  return dollars.format(Number(amount.toFixed(8)));
}
