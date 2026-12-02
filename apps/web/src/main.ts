import { createServer } from 'node:http';

const port = Number(process.env.WEB_PORT ?? 3001);

const server = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  response.end('Lucidity web placeholder\n');
});

server.listen(port, '0.0.0.0', () => {
  console.log(`web placeholder listening on port ${port}`);
});
