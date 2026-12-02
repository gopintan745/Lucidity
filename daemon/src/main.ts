import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import dotenv from 'dotenv';

dotenv.config();
interface HealthResponse {
  status: 'ok';
  service: 'local-daemon';
}

interface NotFoundResponse {
  error: 'not_found';
}

const port = Number(process.env.PORT ?? 7070);

const server = createServer((request: IncomingMessage, response: ServerResponse) => {
  if (request.method === 'GET' && request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({ status: 'ok', service: 'local-daemon' } satisfies HealthResponse),
    );
    return;
  }

  response.writeHead(404, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ error: 'not_found' } satisfies NotFoundResponse));
});

server.listen(port, '0.0.0.0', () => {
  console.log(`local daemon listening on port ${port}`);
});
