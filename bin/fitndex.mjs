#!/usr/bin/env node
// fitndex - bar velocity from a phone video, from the command line. `fitndex help` says how.
const major = Number(process.versions.node.split('.')[0]);
if (major < 20) {
  console.error(`fitndex needs Node 20 or newer. This is Node ${process.versions.node}.`);
  process.exit(1);
}
const { main } = await import('../lib/cli.mjs');
process.exitCode = await main(process.argv.slice(2));
