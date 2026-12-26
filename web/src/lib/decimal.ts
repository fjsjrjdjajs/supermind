/*
Copyright (C) 2023-2026 SuperMind

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

*/
// Callers pass a finite number rendered as a string or a validated decimal.
// Keep the decimal value exact until the final rounding to wallet units.
export function decimalRatio(value: string) {
  const [mantissa, exponent = '0'] = value.split('e')
  const [whole, fraction = ''] = mantissa.split('.')
  const scale = fraction.length - Number(exponent)
  return {
    numerator:
      BigInt(`${whole}${fraction}`) * 10n ** BigInt(Math.max(-scale, 0)),
    denominator: 10n ** BigInt(Math.max(scale, 0)),
  }
}
