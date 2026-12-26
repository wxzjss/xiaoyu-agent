const http = require('http');
const fs = require('fs');
const path = require('path');
const root = __dirname;
const LT = String.fromCharCode(60);
const GT = String.fromCharCode(62);
const page = [
  LT + '!DOCTYPE html' + GT,
  LT + 'html lang="zh"' + GT + LT + 'head' + GT,
  LT + 'meta charset="utf-8"' + GT,
  LT + 'title' + GT + 'audio live' + LT + '/title' + GT,
  LT + 'style' + GT + 'body{background:#0b1220;color:#cfe;font:14px monospace;padding:16px;white-space:pre}' + LT + '/style' + GT,
  LT + '/head' + GT + LT + 'body' + GT,
  LT + 'pre id="log"' + GT + 'running...' + LT + '/pre' + GT,
  LT + 'script src="./30-audio.js"' + GT + LT + '/script' + GT,
  LT + 'script src="./__live.js"' + GT + LT + '/script' + GT,
  LT + 'script' + GT,
  'setTimeout(function(){if(window.__RESULT)document.getElementById("log").textContent=window.__RESULT;},4200);',
  LT + '/script' + GT,
  LT + '/body' + GT + LT + '/html' + GT
].join('\n');
const js = (f) => fs.readFileSync(path.join(root, f));

http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/' || p === '/__test.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(page);
    return;
  }
  if (p === '/30-audio.js' || p === '/__live.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    res.end(js(p.slice(1)));
    return;
  }
  res.writeHead(404);
  res.end('no');
}).listen(18766, () => console.log('listen 18766'));
