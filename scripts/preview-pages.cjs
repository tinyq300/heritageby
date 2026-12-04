'use strict';
const path = require('node:path');
const { createServer } = require('../backend/server.cjs');
const port = Number(process.env.PREVIEW_PORT || 4173);
createServer({ staticRoot: path.join(__dirname, '../dist/pages'), basePath: '/heritageby' }).listen(port, '127.0.0.1', () => console.log(`Pages preview: http://127.0.0.1:${port}/heritageby/`));
