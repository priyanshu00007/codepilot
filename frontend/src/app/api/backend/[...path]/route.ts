import { NextRequest } from "next/server";
import fs from "fs";
import path from "path";

const BACKEND = process.env.CODEPILOT_BACKEND_URL || "http://127.0.0.1:8765";

function readToken(): string {
  if (process.env.CODEPILOT_API_TOKEN) return process.env.CODEPILOT_API_TOKEN.trim();
  const candidates = [
    path.resolve(process.cwd(), "../backend/.codepilot-token"),
    path.resolve(process.cwd(), "backend/.codepilot-token"),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(/*turbopackIgnore: true*/ file)) {
        const token = fs.readFileSync(/*turbopackIgnore: true*/ file, "utf-8").trim();
        if (token) return token;
      }
    } catch {
      /* try next candidate */
    }
  }
  return "";
}

async function proxy(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path: segments } = await context.params;
  const target = `${BACKEND}/${segments.map((s) => encodeURIComponent(s)).join("/")}${req.nextUrl.search}`;
  const headers = new Headers();
  const contentType = req.headers.get("content-type");
  const accept = req.headers.get("accept");
  if (contentType) headers.set("content-type", contentType);
  if (accept) headers.set("accept", accept);
  const token = readToken();
  if (token) headers.set("X-CodePilot-Token", token);

  try {
    const init: RequestInit = { method: req.method, headers, cache: "no-store" };
    if (req.method !== "GET" && req.method !== "HEAD") {
      init.body = await req.arrayBuffer();
    }
    const upstream = await fetch(target, init);
    const resHeaders = new Headers();
    const upstreamType = upstream.headers.get("content-type");
    if (upstreamType) resHeaders.set("content-type", upstreamType);
    if ((upstreamType || "").includes("text/event-stream")) {
      resHeaders.set("cache-control", "no-cache, no-transform");
      resHeaders.set("x-accel-buffering", "no");
    }
    return new Response(upstream.body, { status: upstream.status, headers: resHeaders });
  } catch {
    return Response.json(
      { detail: "Backend offline — start uvicorn on 127.0.0.1:8765" },
      { status: 502 },
    );
  }
}

export {
  proxy as GET,
  proxy as POST,
  proxy as PUT,
  proxy as PATCH,
  proxy as DELETE,
};
