'use strict';

const express = require('express');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT = __dirname;

app.disable('x-powered-by');

app.use(
  express.static(ROOT, {
    index: 'index.html',
    setHeaders(res, filePath) {
      const base = path.basename(filePath);
      if (filePath.endsWith('.webmanifest')) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      }
      if (base === 'sw.js' || base === 'pwa-version.json') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      } else if (/\.(html|js|css|webmanifest)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  })
);

app.get('*', (req, res) => {
  if (/\.(js|mjs|css|png|webp|jpg|jpeg|svg|ico|mp3|wav|json|webmanifest|map)$/i.test(req.path)) {
    res.status(404).end();
    return;
  }
  res.sendFile(path.join(ROOT, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
});
