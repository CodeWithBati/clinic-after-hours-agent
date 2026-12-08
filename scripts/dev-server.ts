// Local stand-in for Vercel: serves the api/ handlers on http://localhost:3000. Usage: npm run dev
import { createServer } from "node:http";

type Handler = (request: Request) => Response | Promise<Response>;

const routes: Record<string, () => Promise<Handler>> = {
  "GET /api/health": async () => (await import("../api/health.js")).GET,
  "POST /api/check-availability": async () => (await import("../api/check-availability.js")).POST,
  "POST /api/book-appointment": async () => (await import("../api/book-appointment.js")).POST,
  "POST /api/take-message": async () => (await import("../api/take-message.js")).POST,
};

const port = Number(process.env.PORT ?? 3000);

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);
  const load = routes[`${req.method} ${url.pathname}`];
  if (!load) {
    res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    return;
  }
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const request = new Request(url, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks),
    });
    const response = await (await load())(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (err) {
    console.error(err);
    res.writeHead(500, { "content-type": "text/plain" }).end("Internal error");
  }
}).listen(port, () => console.log(`Local API on http://localhost:${port}  (try /api/health)`));
