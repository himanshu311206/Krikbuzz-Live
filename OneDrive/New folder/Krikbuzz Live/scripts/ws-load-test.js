const WebSocket = require('ws');
const url = process.env.WS_URL || 'ws://127.0.0.1:3000/ws?matchId=demo&since=999999';
const clients = Number(process.env.CLIENTS || 50);
let received = 0; const latencies = [];
for (let i = 0; i < clients; i++) {
  const ws = new WebSocket(url);
  ws.on('message', raw => { const message = JSON.parse(raw); if (message.type === 'ball') { received++; latencies.push(Date.now() - new Date(message.timestamp).getTime()); ws.close(); if (received === clients) { const worst = Math.max(...latencies); if (worst > 1000) { console.error(`Fan-out latency target failed: ${worst}ms`); process.exit(1); } console.log(`All ${clients} clients received the live ball; worst fan-out latency: ${worst}ms`); process.exit(0); } } });
  ws.on('error', error => { console.error(error.message); process.exit(1); });
}
setTimeout(() => { console.error(`${received}/${clients} clients received a live ball within the test window`); process.exit(1); }, 5000);
