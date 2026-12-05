// Dev stand-in for functions/api/layout-vote.ts: the same handler over an in-memory tally that lasts until the server restarts.
export function layoutVoteDevApi() {
  let store;
  return {
    name: 'layout-vote-dev-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/layout-vote', async (req, res, next) => {
        try {
          const { handleLayoutVote, memoryLayoutVoteStore } = await server.ssrLoadModule('/src/lib/layout-vote-handler.ts');
          store ??= memoryLayoutVoteStore();
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const headers = new Headers(Object.entries(req.headers).filter(([, value]) => typeof value === 'string'));
          headers.set('x-forwarded-for', req.socket.remoteAddress ?? 'unknown');
          const request = new Request(new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`), {
            method: req.method,
            headers,
            body: chunks.length ? Buffer.concat(chunks) : undefined,
          });
          const response = await handleLayoutVote(request, store);
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(await response.text());
        } catch (error) {
          next(error);
        }
      });
    },
  };
}
