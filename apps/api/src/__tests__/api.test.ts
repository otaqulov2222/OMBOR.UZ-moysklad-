import { describe, expect, it, afterAll } from 'vitest';
import { buildApp } from '../app.js';
import { decryptSecret, encryptSecret, hashToken } from '../lib/crypto.js';

describe('Ombor.uz API Core & Security', () => {
  const appPromise = buildApp();

  afterAll(async () => {
    const app = await appPromise;
    await app.close();
  });

  it('GET /health returns 200 ok', async () => {
    const app = await appPromise;
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.status).toBe('ok');
  });

  it('rejects unauthenticated access to protected endpoints with 401', async () => {
    const app = await appPromise;
    const res = await app.inject({ method: 'GET', url: '/api/v1/products' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });

  it('enforces RBAC permissions on protected endpoints (403 when missing permission)', async () => {
    const app = await appPromise;
    const token = app.jwt.sign({
      userId: '00000000-0000-0000-0000-000000000001',
      organizationId: '00000000-0000-0000-0000-000000000002',
      employeeId: '00000000-0000-0000-0000-000000000003',
      roleId: '00000000-0000-0000-0000-000000000004',
      branchId: null,
      permissions: ['catalog:read'],
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/products',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Test', sku: 'TST-1' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
  });

  it('encrypts and decrypts integration secrets with AES-256-GCM', () => {
    const secret = 'moysklad-api-token-super-secret';
    const encrypted = encryptSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(decryptSecret(encrypted)).toBe(secret);
    expect(hashToken('abc')).toHaveLength(64);
  });
});
