'use strict';

// Action entry point (bundled into dist/index.js by scripts/build.js).

const { run } = require('./run');
const { annotation } = require('./actions');

run().then(
  (exitCode) => {
    process.exitCode = exitCode;
  },
  (err) => {
    console.log(annotation('error', `zonewatch-action crashed: ${(err && err.stack) || err}`));
    process.exitCode = 1;
  },
);
