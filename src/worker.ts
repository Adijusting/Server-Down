import { dispatchIntent, errorPayload, handleStateRequest } from './server/api';
import { D1Store, type D1DatabaseLike } from './server/d1-store';
import { GameError, GameService } from './server/service';

interface Env {
  DB: D1DatabaseLike;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > 8192) {
    throw new GameError('PAYLOAD_TOO_LARGE', 'Request body is too large.', 413);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new GameError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }
}

async function handleApi(request: Request, env: Env, pathname: string): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse(
      { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for this endpoint.' }, penalty: false },
      405,
    );
  }

  const service = new GameService(new D1Store(env.DB));

  try {
    const raw = await readJsonBody(request);
    if (pathname === '/api/intent') {
      const result = await dispatchIntent(service, raw);
      return jsonResponse({ ok: true, ...result });
    }
    if (pathname === '/api/state') {
      const state = await handleStateRequest(service, raw);
      return jsonResponse({ ok: true, state });
    }
    return jsonResponse(
      { ok: false, error: { code: 'NOT_FOUND', message: 'Unknown API route.' }, penalty: false },
      404,
    );
  } catch (error) {
    if (error instanceof GameError) {
      return jsonResponse({ ok: false, ...errorPayload(error) }, error.httpStatus);
    }
    console.error('Unhandled API error', error);
    return jsonResponse(
      { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Server error. Try again.' }, penalty: false },
      500,
    );
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return handleApi(request, env, url.pathname);
    }
    return env.ASSETS.fetch(request);
  },
};
