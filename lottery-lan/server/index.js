#!/usr/bin/env node
const { runLauncher } = require('../launcher.cjs');
runLauncher({ startPort: Number(process.env.PORT || process.argv[2] || 8888), openBrowser: () => {} }).catch(error => { console.error(error.message); process.exitCode = 1; });
