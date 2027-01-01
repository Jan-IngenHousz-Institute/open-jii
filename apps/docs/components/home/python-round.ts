/**
 * What Python prints for `round(value, 2)`. JavaScript rounds a value halfway between two
 * hundredths up and Python to the even one. Only an odd number of eighths lies exactly halfway.
 */
export function pythonRound(value: number) {
  const isHalfway = Math.abs(value * 8) % 2 === 1;
  const even = 2 * Math.round(value * 50);
  return (isHalfway ? even / 100 : value).toFixed(2).replace(/0$/, "");
}
