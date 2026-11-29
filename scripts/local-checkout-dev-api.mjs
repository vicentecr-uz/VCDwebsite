const allowedOrigins = new Set(['https://vicentecr.uz', 'https://www.vicentecr.uz']);

export function localCheckoutDevApi() {
  return {
    name: 'local-checkout-dev-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/local-checkout', (req, res) => {
        const origin = req.headers.origin ?? '';
        if (!allowedOrigins.has(origin)) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader('access-control-allow-origin', origin);
        res.setHeader('access-control-allow-private-network', 'true');
        res.setHeader('vary', 'origin');
        res.setHeader('cache-control', 'no-store');
        res.statusCode = 204;
        res.end();
      });
    },
  };
}
