import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../../api/db-state.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function createEnv() {
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
  } as any;
}

describe('api/db-state keepalive handler', () => {
  it('executa escrita em __keepalive__ e leituras leves autenticadas com service_role', async () => {
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = (init?.headers || {}) as Record<string, string>;
      calls.push({
        url,
        method: init?.method || 'GET',
        headers,
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      return new Response(JSON.stringify([]), {
        status: init?.method === 'POST' ? 201 : 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const req = new Request('https://eden-ia.pages.dev/api/db-state?action=keepalive', {
      method: 'POST',
    });

    const res = await handler(req, createEnv());
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');

    const json = (await res.json()) as Record<string, unknown>;
    assert.equal(json.configured, true);
    assert.equal(json.ok, true);
    assert.equal(json.mode, 'read+write');
    assert.equal(json.checks, 4);

    assert.equal(calls.length, 4);
    assert.equal(calls[0].method, 'POST');
    assert.ok(calls[0].url.includes('/rest/v1/synap_user_state?on_conflict=id'));
    assert.equal(calls[0].headers.apikey, 'test-service-role-key');
    assert.equal(calls[0].headers.Authorization, 'Bearer test-service-role-key');
    const writeBody = JSON.parse(calls[0].body || '{}') as Record<string, unknown>;
    assert.equal(writeBody.id, '__keepalive__');

    assert.ok(calls[1].url.includes('synap_user_state?id=eq.__keepalive__'));
    assert.ok(calls[2].url.includes('synap_conversations?select=id&limit=1'));
    assert.ok(calls[3].url.includes('synap_repositories?select=id&limit=1'));
  });

  it('falha com status não-200 e ok:false quando Supabase está pausado ou retorna erro', async () => {
    globalThis.fetch = (async () => {
      return new Response('error code: 1016\n', { status: 530 });
    }) as typeof fetch;

    const req = new Request('https://eden-ia.pages.dev/api/db-state?action=keepalive', {
      method: 'GET',
    });

    const res = await handler(req, createEnv());
    assert.equal(res.status, 530);

    const json = (await res.json()) as Record<string, unknown>;
    assert.equal(json.configured, true);
    assert.equal(json.ok, false);
    assert.equal(json.step, 'write_keepalive');
  });

  it('mantém action=get consultando estritamente id=eq.default', async () => {
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(typeof input === 'string' ? input : input.toString());
      return new Response(JSON.stringify([]), { status: 200 });
    }) as typeof fetch;

    const req = new Request('https://eden-ia.pages.dev/api/db-state?action=get', {
      method: 'GET',
    });

    const res = await handler(req, createEnv());
    assert.equal(res.status, 200);
    assert.equal(requestedUrls.length, 1);
    assert.ok(requestedUrls[0].includes('/rest/v1/synap_user_state?id=eq.default&limit=1'));
  });
});
