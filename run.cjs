'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {run, batch} = require('./src/experiment.cjs');

function main(args) {
  const [option, raw] = args;
  const custom = option === '--hz' && args.length === 2 && /^-?\d+$/.test(raw) &&
    Math.abs(Number(raw)) <= 8500;
  if (args.length && !custom && !(args.length === 1 &&
      ['--fault', '--json', '--figure', '--check-figure'].includes(option))) {
    throw Error('expected --hz INTEGER (-8500..8500), --fault, --json, --figure or --check-figure');
  }
  const data = run(option === '--fault');
  if (option === '--json') return console.log(JSON.stringify(data, null, 2));
  if (option === '--figure' || option === '--check-figure') {
    const svg = require('./src/figure.cjs')(data);
    const file = path.join(__dirname, 'results.svg');
    if (option === '--figure') fs.writeFileSync(file, svg);
    else if (fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== svg) {
      throw Error('stale results.svg');
    }
  }
  for (const [name, group] of Object.entries({main: data.main, '+8499 Hz': data.plus, '-8499 Hz': data.minus})) {
    console.log(name);
    console.table(group, ['frames', 'accepted', 'rejects', 'wrongLocks', 'bitErrors', 'erasures', 'frameErrors', 'trials']);
  }
  console.log('Noiseless tail energy', data.tailEnergy);
  console.table(data.payload);
  if (custom) console.log('Additional 16 frames at ' + raw + ' Hz', batch([Number(raw)], true));
  console.log('PASS: fixed regression counts and paired decisions');
}
try {
  main(process.argv.slice(2));
} catch (error) {
  console.error('FAIL:', error.message);
  process.exitCode = 1;
}
