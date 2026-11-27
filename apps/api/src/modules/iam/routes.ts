import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { PERMISSIONS } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { hashToken } from '../../lib/crypto.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { recordAudit } from '../../lib/audit.js';
import { ConflictError, NotFoundError } from '../../lib/errors.js';
import * as iamService from './service.js';

const registerSchema = z.object({
  organizationName: z.string().min(2).max(120),
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(8).max(100),
  phone: z.string().optional(),
  locale: z.enum(['uz', 'ru', 'en']).optional(),
  defaultCurrency: z.enum(['UZS', 'USD', 'EUR']).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

export async function iamRoutes(app: FastifyInstance) {
  app.post('/auth/register', async (request, reply) => {
    const body = registerSchema.parse(request.body);
    const result = await iamService.registerOrganizationAndOwner(body);

    const cred = await iamService.verifyUserCredentials(body.email, body.password);
    const accessToken = app.jwt.sign(
      {
        userId: cred.user.id,
        organizationId: cred.organization.id,
        employeeId: cred.employee.id,
        roleId: cred.role.id,
        branchId: cred.employee.branchId,
        permissions: cred.permissions,
      },
      { expiresIn: '15m' }
    );
    const refresh = await iamService.issueRefreshToken(cred.user.id);

    return reply.status(201).send({
      success: true,
      data: {
        accessToken,
        refreshToken: refresh.rawToken,
        user: {
          id: result.user.id,
          email: result.user.email,
          fullName: result.user.fullName,
        },
        organization: result.org,
        permissions: cred.permissions,
      },
    });
  });

  app.post('/auth/login', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request) => {
    const body = loginSchema.parse(request.body);
    const cred = await iamService.verifyUserCredentials(body.email, body.password);

    const accessToken = app.jwt.sign(
      {
        userId: cred.user.id,
        organizationId: cred.organization.id,
        employeeId: cred.employee.id,
        roleId: cred.role.id,
        branchId: cred.employee.branchId,
        permissions: cred.permissions,
      },
      { expiresIn: '15m' }
    );
    const refresh = await iamService.issueRefreshToken(cred.user.id);

    await recordAudit({
      organizationId: cred.organization.id,
      userId: cred.user.id,
      entityType: 'User',
      entityId: cred.user.id,
      action: 'LOGIN',
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    });

    return {
      success: true,
      data: {
        accessToken,
        refreshToken: refresh.rawToken,
        user: {
          id: cred.user.id,
          email: cred.user.email,
          fullName: cred.user.fullName,
          preferredLocale: cred.user.preferredLocale,
        },
        organization: cred.organization,
        role: { id: cred.role.id, name: cred.role.name },
        permissions: cred.permissions,
      },
    };
  });

  app.post('/auth/refresh', async (request) => {
    const body = refreshSchema.parse(request.body);
    const rotated = await iamService.rotateRefreshToken(body.refreshToken);

    const accessToken = app.jwt.sign(
      {
        userId: rotated.user.id,
        organizationId: rotated.organization.id,
        employeeId: rotated.employee.id,
        roleId: rotated.employee.roleId,
        branchId: rotated.employee.branchId,
        permissions: rotated.permissions,
      },
      { expiresIn: '15m' }
    );

    return {
      success: true,
      data: {
        accessToken,
        refreshToken: rotated.refreshToken,
      },
    };
  });

  app.post('/auth/logout', async (request) => {
    const body = refreshSchema.safeParse(request.body);
    if (body.success) {
      await prisma.refreshToken.updateMany({
        where: { tokenHash: hashToken(body.data.refreshToken), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return { success: true, data: { loggedOut: true } };
  });

  app.get('/auth/me', { preHandler: [authenticate] }, async (request) => {
    const profile = await iamService.getProfile(request.auth.userId, request.auth.organizationId);
    return {
      success: true,
      data: {
        ...profile,
        permissions: profile.role.permissions.map((p) => p.permission.code),
      },
    };
  });

  app.patch('/auth/locale', { preHandler: [authenticate] }, async (request) => {
    const { locale } = z.object({ locale: z.enum(['uz', 'ru']) }).parse(request.body);
    await prisma.user.update({
      where: { id: request.auth.userId },
      data: { preferredLocale: locale },
    });
    return { success: true, data: { preferredLocale: locale } };
  });

  app.post('/auth/change-password', { preHandler: [authenticate] }, async (request) => {
    const body = z
      .object({
        currentPassword: z.string().min(1),
        newPassword: z.string().min(8).max(100),
      })
      .parse(request.body);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: request.auth.userId } });
    const valid = await bcrypt.compare(body.currentPassword, user.passwordHash);
    if (!valid) {
      throw new ConflictError('INVALID_PASSWORD', 'Current password is incorrect');
    }

    const passwordHash = await bcrypt.hash(body.newPassword, 12);
    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
      prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await recordAudit({
      organizationId: request.auth.organizationId,
      userId: request.auth.userId,
      entityType: 'User',
      entityId: user.id,
      action: 'PASSWORD_CHANGE',
    });

    return { success: true, data: { changed: true } };
  });

  // Roles & Permissions
  app.get('/roles', { preHandler: [authenticate, requirePermission(PERMISSIONS.IAM_READ)] }, async (request) => {
    const roles = await prisma.role.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { permissions: { include: { permission: true } }, _count: { select: { employees: true } } },
      orderBy: { name: 'asc' },
    });
    return { success: true, data: roles };
  });

  app.get('/permissions', { preHandler: [authenticate, requirePermission(PERMISSIONS.IAM_READ)] }, async () => {
    const permissions = await prisma.permission.findMany({ orderBy: { code: 'asc' } });
    return { success: true, data: permissions };
  });

  app.post('/roles', { preHandler: [authenticate, requirePermission(PERMISSIONS.IAM_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(2).max(60),
        description: z.string().optional(),
        permissionCodes: z.array(z.string()).min(1),
      })
      .parse(request.body);

    const perms = await prisma.permission.findMany({ where: { code: { in: body.permissionCodes } } });
    const role = await prisma.role.create({
      data: {
        organizationId: request.auth.organizationId,
        name: body.name,
        description: body.description,
        permissions: { create: perms.map((p) => ({ permissionId: p.id })) },
      },
      include: { permissions: { include: { permission: true } } },
    });

    await recordAudit({
      organizationId: request.auth.organizationId,
      userId: request.auth.userId,
      entityType: 'Role',
      entityId: role.id,
      action: 'CREATE',
      afterJson: { name: role.name, permissions: body.permissionCodes },
    });

    return reply.status(201).send({ success: true, data: role });
  });

  // Employees
  app.get('/employees', { preHandler: [authenticate, requirePermission(PERMISSIONS.IAM_READ)] }, async (request) => {
    const employees = await prisma.employee.findMany({
      where: { organizationId: request.auth.organizationId },
      include: {
        user: { select: { id: true, email: true, fullName: true, phone: true, isActive: true } },
        role: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: employees };
  });

  app.post('/employees', { preHandler: [authenticate, requirePermission(PERMISSIONS.IAM_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        email: z.string().email(),
        fullName: z.string().min(2),
        password: z.string().min(8),
        phone: z.string().optional(),
        roleId: z.string().uuid(),
        branchId: z.string().uuid().optional(),
        position: z.string().optional(),
      })
      .parse(request.body);

    const role = await prisma.role.findFirst({
      where: { id: body.roleId, organizationId: request.auth.organizationId },
    });
    if (!role) throw new NotFoundError('Role');

    const existingUser = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
    if (existingUser) throw new ConflictError('EMAIL_EXISTS', 'User with this email already exists');

    const passwordHash = await bcrypt.hash(body.password, 12);
    const employee = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: body.email.toLowerCase(),
          fullName: body.fullName,
          passwordHash,
          phone: body.phone,
        },
      });
      return tx.employee.create({
        data: {
          organizationId: request.auth.organizationId,
          userId: user.id,
          roleId: role.id,
          branchId: body.branchId,
          position: body.position,
        },
        include: {
          user: { select: { id: true, email: true, fullName: true, phone: true } },
          role: { select: { id: true, name: true } },
        },
      });
    });

    await recordAudit({
      organizationId: request.auth.organizationId,
      userId: request.auth.userId,
      entityType: 'Employee',
      entityId: employee.id,
      action: 'CREATE',
      afterJson: { email: body.email, roleId: role.id },
    });

    return reply.status(201).send({ success: true, data: employee });
  });

  // Audit Logs
  app.get('/audit-logs', { preHandler: [authenticate, requirePermission(PERMISSIONS.AUDIT_READ)] }, async (request) => {
    const query = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(25),
      })
      .parse(request.query);

    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where: { organizationId: request.auth.organizationId },
        include: { user: { select: { fullName: true, email: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.auditLog.count({ where: { organizationId: request.auth.organizationId } }),
    ]);

    return {
      success: true,
      data: items,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  });
}
