import { createServerApp } from './app.js';

const PORT = Number(process.env.KULIAHKU_API_PORT) || 3001;
const HOST = '127.0.0.1';

const server = createServerApp();

server.listen(PORT, HOST, () => {
  console.log(`[kuliahku-api] Backend lokal berjalan di http://${HOST}:${PORT}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
