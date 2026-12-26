// A stand-in for Discord's API: records what the bot sends, returns fake ids.
import http from 'node:http';
const log = [];
let n = 0;
http
  .createServer((req, res) => {
    let b = '';
    req.on('data', c => (b += c));
    req.on('end', () => {
      const url = req.url.replace(/^\/api\/v10/, '');
      if (url === '/__log') {
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify(log));
      }
      const body = b ? JSON.parse(b) : null;
      log.push({
        method: req.method,
        url,
        body,
        auth: req.headers.authorization,
      });
      res.setHeader('content-type', 'application/json');
      if (req.method === 'POST' && url === '/users/@me/channels')
        return res.end(JSON.stringify({id: 'dm-' + body.recipient_id}));
      if (req.method === 'POST' && /\/channels\/[^/]+\/messages$/.test(url))
        return res.end(JSON.stringify({id: 'm' + ++n}));
      if (req.method === 'PATCH') return res.end(JSON.stringify({id: 'x'}));
      if (req.method === 'PUT' && body === null) {
        res.statusCode = 204;
        return res.end();
      }
      if (req.method === 'PUT') return res.end(JSON.stringify(body));
      res.statusCode = 404;
      res.end('{}');
    });
  })
  .listen(8799, '127.0.0.1');
