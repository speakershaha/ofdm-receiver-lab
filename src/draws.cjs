'use strict';

// Indexed form of Tommy Ettinger's 2017 Mulberry32 (CC0 1.0 source).
// See INPUTS.md for the upstream notice, derivation and limits of the stream.
const lowWord = value => BigInt.asUintN(32, value);
const fold = (word, places) => word ^ (word >> places);

// Index zero corresponds to the first word *after* advancing from the seed.
// There is no shared state, so a sample can be reconstructed in any order.
function wordAt(seed, index) {
  const position = BigInt(index) + 1n;
  const counter = lowWord(BigInt(seed) + position * 0x6d2b79f5n);
  const product = lowWord((counter | 1n) * fold(counter, 15n));
  const addend = (product | 61n) * fold(product, 7n);
  const combined = product ^ lowWord(product + addend);
  return Number(fold(combined, 14n));
}

module.exports = {wordAt};
