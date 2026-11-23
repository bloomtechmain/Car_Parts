// Minimal SMTP sink: accepts every message and saves it as a .eml file (no relaying, local only).
const net = require('net');
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, 'mail');
fs.mkdirSync(OUT, { recursive: true });
let n = 0;
net.createServer((sock) => {
  let data = false, buf = '', msg = '', rcpt = [];
  const send = (l) => sock.write(l + '\r\n');
  send('220 sink ESMTP');
  sock.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data) {
        if (line === '.') {
          data = false;
          fs.writeFileSync(path.join(OUT, `${Date.now()}-${++n}.eml`), `X-Rcpt: ${rcpt.join(',')}\r\n` + msg);
          msg = ''; rcpt = [];
          send('250 OK queued');
        } else msg += (line.startsWith('..') ? line.slice(1) : line) + '\r\n';
        continue;
      }
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === 'EHLO') { send('250-sink'); send('250 AUTH PLAIN LOGIN'); }
      else if (cmd === 'HELO') send('250 sink');
      else if (cmd === 'AUTH') send('235 OK');
      else if (cmd === 'MAIL') send('250 OK');
      else if (cmd === 'RCPT') { rcpt.push(line.slice(8)); send('250 OK'); }
      else if (cmd === 'DATA') { data = true; send('354 go'); }
      else if (cmd === 'QUIT') { send('221 bye'); sock.end(); }
      else if (cmd === 'RSET' || cmd === 'NOOP') send('250 OK');
      else send('250 OK');
    }
  });
  sock.on('error', () => {});
}).listen(2525, '127.0.0.1', () => console.log('smtp sink on 2525'));
