// Server-Sent Events (SSE) Realtime Broadcast Hub
// Keeps connected browsers in sync without polling

class RealtimeHub {
  constructor() {
    this.subscribers = new Set();
  }

  subscribe(req, res, channels = []) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
    });

    const client = {
      res,
      channels: new Set(channels),
      id: Math.random().toString(36).slice(2),
    };

    this.subscribers.add(client);

    // Initial ping
    res.write(`data: ${JSON.stringify({ type: 'connected', id: client.id })}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        this.subscribers.delete(client);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      this.subscribers.delete(client);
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
  }

  publish(channel, data) {
    const payload = `event: ${data.event || 'message'}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.subscribers) {
      if (client.channels.has(channel) || client.channels.has('*')) {
        try {
          client.res.write(payload);
        } catch {
          this.subscribers.delete(client);
        }
      }
    }
  }
}

export const realtime = new RealtimeHub();

