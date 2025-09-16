#!/usr/bin/env node
const { AppInterface } = require('./ui/interface');

(async () => {
  const app = new AppInterface();
  await app.start();
})();
