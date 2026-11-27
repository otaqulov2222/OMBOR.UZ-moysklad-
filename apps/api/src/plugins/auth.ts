import type { FastifyRequest, FastifyReply } from 'fastify';
import type { PermissionCode } from '@ombor/shared';
import { ForbiddenError, UnauthorizedError } from '../lib/errors.js';

export interface AuthContext {
  userId: string;
  organizationId: string;
  employeeId: string;
  roleId: string;
  branchId: string | null;
  permissions: PermissionCode[];
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext;
  }
}

export async function authenticate(request: FastifyRequest, _reply: FastifyReply) {
  try {
    const payload = await request.jwtVerify<AuthContext>();
    if (!payload.userId || !payload.organizationId) {
      throw new UnauthorizedError('Invalid token claims');
    }
    request.auth = payload;
  } catch {
    throw new UnauthorizedError('Invalid or expired access token');
  }
}

export function requirePermission(...required: PermissionCode[]) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    if (!request.auth) {
      throw new UnauthorizedError();
    }
    const hasAll = required.every((perm) => request.auth.permissions.includes(perm));
    if (!hasAll) {
      throw new ForbiddenError(`Missing required permission: ${required.join(', ')}`);
    }
  };
}
