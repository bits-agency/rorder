// Server-Sent Events (SSE) Realtime Broadcast Hub
// Keeps connected browsers in sync without polling

const MAX_SSE_GLOBAL = 500;
const MAX_SSE_PER_IP = 12;

class RealtimeHub {
  constructor() {
    this.subscribers = new Set();
    this.byIp = new Map();
  }

  _remove(client) {
    if (!this.subscribers.delete(client)) return;
    const count = (this.byIp.get(client.ip) || 1) - 1;
    if (count <= 0) this.byIp.delete(client.ip);
    else this.byIp.set(client.ip, count);
  }

  subscribe(req, res, channels = [], clientIp = 'unknown') {
    const ipCount = this.byIp.get(clientIp) || 0;
    if (this.subscribers.size >= MAX_SSE_GLOBAL || ipCount >= MAX_SSE_PER_IP) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, code: 'RATE_LIMITED', error: 'Too many active realtime connections.' }));
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
    });

    const client = {
      res,
      channels: new Set(channels),
      id: Math.random().toString(36).slice(2),
      ip: clientIp,
    };

    this.subscribers.add(client);
    this.byIp.set(clientIp, ipCount + 1);

    // Initial ping
    res.write(`data: ${JSON.stringify({ type: 'connected', id: client.id })}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        this._remove(client);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      this._remove(client);
    });
  }

  closeAll() {
    for (const client of this.subscribers) {
      try {
        client.res.end();
      } catch {
        // ignore closed sockets
      }
    }
    this.subscribers.clear();
    this.byIp.clear();
  }

  publish(channel, data) {
    const payload = `event: ${data.event || 'message'}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.subscribers) {
      if (client.channels.has(channel) || client.channels.has('*')) {
        try {
          client.res.write(payload);
        } catch {
          this._remove(client);
        }
      }
    }
  }
}

export const realtime = new RealtimeHub();

