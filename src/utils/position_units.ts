const floatBits = new DataView(new ArrayBuffer(8));

// All finite doubles are integer multiples of 2^-1074. Use that common unit
// when adding geometric offsets would round away a document coordinate.
export function positionUnits(value: number): bigint {
  floatBits.setFloat64(0, value);
  const bits = floatBits.getBigUint64(0);
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  const units = exponent === 0 ? fraction : ((1n << 52n) | fraction) << BigInt(exponent - 1);
  return value < 0 ? -units : units;
}

// The smallest representable position at or above the given exact sum.
export function ceilPosition(units: bigint): number {
  const magnitude = units < 0n ? -units : units;
  const shift = Math.max(0, magnitude.toString(2).length - 53);
  const significand = -((-units) >> BigInt(shift));
  return Number(significand) * 2 ** (shift - 1074);
}

// Round an exact document coordinate once, including halfway ties to even.
export function nearestPosition(units: bigint): number {
  const magnitude = units < 0n ? -units : units;
  const shift = BigInt(Math.max(0, magnitude.toString(2).length - 53));
  let significand = magnitude >> shift;
  const twiceRemainder = (magnitude - (significand << shift)) * 2n;
  const step = 1n << shift;
  if (twiceRemainder > step || (twiceRemainder === step && significand % 2n === 1n)) significand++;
  return Number(units < 0n ? -significand : significand) * 2 ** (Number(shift) - 1074);
}
