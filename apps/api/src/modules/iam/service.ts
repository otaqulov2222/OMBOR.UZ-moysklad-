import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_DEFINITIONS,
  type PermissionCode,
} from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { hashToken } from '../../lib/crypto.js';
import { ConflictError, UnauthorizedError, NotFoundError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import { ensureDefaultPipeline } from '../crm/service.js';
import { ensureDefaultChartOfAccounts } from '../finance/accounting.service.js';

export interface RegisterInput {
  organizationName: string;
  fullName: string;
  email: string;
  password: string;
  phone?: string;
  locale?: string;
  defaultCurrency?: string;
}

export async function ensurePermissionsSeeded() {
  await prisma.permission.createMany({
    data: ALL_PERMISSIONS.map((code) => {
      const [module, action] = code.split(':');
      return { code, module, action, description: `${module} ${action}` };
    }),
    skipDuplicates: true,
  });
}

export async function registerOrganizationAndOwner(input: RegisterInput) {
  const existing = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
  if (existing) {
    throw new ConflictError('EMAIL_EXISTS', 'An account with this email already exists');
  }

  await ensurePermissionsSeeded();
  const allPerms = await prisma.permission.findMany();
  const permByCode = new Map(allPerms.map((p) => [p.code, p.id]));

  const passwordHash = await bcrypt.hash(input.password, 12);
  const slugBase = input.organizationName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const slug = `${slugBase || 'org'}-${crypto.randomBytes(3).toString('hex')}`;

  const loc = input.locale === 'ru' ? 'ru' : 'uz';
  const seedNames =
    loc === 'ru'
      ? {
          branch: 'Основной филиал',
          warehouse: 'Основной склад',
          cashAcc: 'Основная касса',
          register: 'Касса #1',
          units: [
            { name: 'Штука', shortName: 'шт', isFractional: false },
            { name: 'Килограмм', shortName: 'кг', isFractional: true },
            { name: 'Литр', shortName: 'л', isFractional: true },
            { name: 'Метр', shortName: 'м', isFractional: true },
          ],
          tax: 'НДС 12%',
        }
      : {
          branch: 'Asosiy filial',
          warehouse: 'Asosiy ombor',
          cashAcc: 'Asosiy kassa',
          register: 'Kassa #1',
          units: [
            { name: 'Dona', shortName: 'dona', isFractional: false },
            { name: 'Kilogramm', shortName: 'kg', isFractional: true },
            { name: 'Litr', shortName: 'l', isFractional: true },
            { name: 'Metr', shortName: 'm', isFractional: true },
          ],
          tax: 'QQS 12%',
        };

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.create({
      data: {
        name: input.organizationName,
        slug,
        locale: input.locale ?? 'uz',
        defaultCurrency: input.defaultCurrency ?? 'UZS',
      },
    });

    const branch = await tx.branch.create({
      data: {
        organizationId: org.id,
        name: seedNames.branch,
        code: 'MAIN',
      },
    });

    const warehouse = await tx.warehouse.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        name: seedNames.warehouse,
        code: 'WH-01',
        type: 'MAIN',
        isDefault: true,
      },
    });

    const cashAcc = await tx.financialAccount.create({
      data: {
        organizationId: org.id,
        name: seedNames.cashAcc,
        type: 'CASH',
        currency: org.defaultCurrency,
      },
    });

    await tx.posRegister.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        warehouseId: warehouse.id,
        name: seedNames.register,
        code: 'POS-01',
        cashAccountId: cashAcc.id,
      },
    });

    await tx.unit.createMany({
      data: seedNames.units.map((u) => ({ organizationId: org.id, ...u })),
    });

    await tx.taxRate.create({
      data: {
        organizationId: org.id,
        name: seedNames.tax,
        ratePercent: 12,
        isDefault: true,
      },
    });

    await ensureDefaultPipeline(tx, org.id);
    await ensureDefaultChartOfAccounts(tx, org.id);

    let ownerRoleId = '';
    for (const [roleName, def] of Object.entries(DEFAULT_ROLE_DEFINITIONS)) {
      const role = await tx.role.create({
        data: {
          organizationId: org.id,
          name: roleName,
          description: def.description,
          isSystem: true,
        },
      });
      if (roleName === 'Organization Owner') {
        ownerRoleId = role.id;
      }
      const rolePerms = def.permissions
        .map((code) => permByCode.get(code))
        .filter((id): id is string => Boolean(id))
        .map((permissionId) => ({ roleId: role.id, permissionId }));

      if (rolePerms.length > 0) {
        await tx.rolePermission.createMany({ data: rolePerms });
      }
    }

    const user = await tx.user.create({
      data: {
        email: input.email.toLowerCase(),
        passwordHash,
        fullName: input.fullName,
        phone: input.phone,
      },
    });

    const employee = await tx.employee.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        roleId: ownerRoleId,
        branchId: branch.id,
        position: 'Owner',
      },
    });

    await recordAudit(
      {
        organizationId: org.id,
        userId: user.id,
        entityType: 'Organization',
        entityId: org.id,
        action: 'REGISTER',
        afterJson: { organizationName: org.name, ownerEmail: user.email },
      },
      tx
    );

    return { org, branch, warehouse, user, employee };
  });
}

export async function verifyUserCredentials(email: string, password: string) {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    include: {
      employees: {
        where: { status: 'ACTIVE' },
        include: {
          organization: true,
          role: {
            include: {
              permissions: { include: { permission: true } },
            },
          },
        },
      },
    },
  });

  if (!user || !user.isActive) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const employee = user.employees[0];
  if (!employee) {
    throw new UnauthorizedError('No active organization membership found');
  }

  let permissions = employee.role.permissions.map(
    (rp) => rp.permission.code as PermissionCode
  );

  if (employee.role.isSystem && employee.role.name === 'Organization Owner' && permissions.length < ALL_PERMISSIONS.length) {
    await ensurePermissionsSeeded();
    const allPerms = await prisma.permission.findMany();
    const existingSet = new Set(employee.role.permissions.map((rp) => rp.permissionId));
    const missing = allPerms
      .filter((p) => !existingSet.has(p.id))
      .map((p) => ({ roleId: employee.role.id, permissionId: p.id }));
    if (missing.length > 0) {
      await prisma.rolePermission.createMany({ data: missing, skipDuplicates: true });
    }
    permissions = allPerms.map((p) => p.code as PermissionCode);
  }

  return {
    user,
    employee,
    organization: employee.organization,
    role: employee.role,
    permissions,
  };
}

export async function issueRefreshToken(userId: string, familyId?: string) {
  const rawToken = crypto.randomBytes(48).toString('hex');
  const tokenHash = hashToken(rawToken);
  const fam = familyId ?? crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await prisma.refreshToken.create({
    data: {
      userId,
      tokenHash,
      familyId: fam,
      expiresAt,
    },
  });

  return { rawToken, familyId: fam, expiresAt };
}

export async function rotateRefreshToken(rawToken: string) {
  const tokenHash = hashToken(rawToken);
  const existing = await prisma.refreshToken.findUnique({ where: { tokenHash } });

  if (!existing) {
    throw new UnauthorizedError('Invalid refresh token');
  }

  if (existing.revokedAt) {
    // Reuse detection: revoke entire token family
    await prisma.refreshToken.updateMany({
      where: { familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw new UnauthorizedError('Refresh token reuse detected; session revoked');
  }

  if (existing.expiresAt < new Date()) {
    throw new UnauthorizedError('Refresh token expired');
  }

  await prisma.refreshToken.update({
    where: { id: existing.id },
    data: { revokedAt: new Date() },
  });

  const user = await prisma.user.findUnique({
    where: { id: existing.userId },
    include: {
      employees: {
        where: { status: 'ACTIVE' },
        include: {
          organization: true,
          role: { include: { permissions: { include: { permission: true } } } },
        },
      },
    },
  });

  if (!user || !user.isActive || !user.employees[0]) {
    throw new UnauthorizedError('User inactive');
  }

  const employee = user.employees[0];
  let permissions = employee.role.permissions.map(
    (rp) => rp.permission.code as PermissionCode
  );

  if (employee.role.isSystem && employee.role.name === 'Organization Owner' && permissions.length < ALL_PERMISSIONS.length) {
    await ensurePermissionsSeeded();
    const allPerms = await prisma.permission.findMany();
    const existingSet = new Set(employee.role.permissions.map((rp) => rp.permissionId));
    const missing = allPerms
      .filter((p) => !existingSet.has(p.id))
      .map((p) => ({ roleId: employee.role.id, permissionId: p.id }));
    if (missing.length > 0) {
      await prisma.rolePermission.createMany({ data: missing, skipDuplicates: true });
    }
    permissions = allPerms.map((p) => p.code as PermissionCode);
  }
  const nextRefresh = await issueRefreshToken(user.id, existing.familyId);

  return {
    user,
    employee,
    organization: employee.organization,
    permissions,
    refreshToken: nextRefresh.rawToken,
  };
}

export async function getProfile(userId: string, organizationId: string) {
  const employee = await prisma.employee.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    include: {
      user: { select: { id: true, email: true, fullName: true, phone: true, preferredLocale: true, mfaEnabled: true } },
      organization: true,
      branch: true,
      role: { include: { permissions: { include: { permission: true } } } },
    },
  });
  if (!employee) throw new NotFoundError('Employee profile');
  return employee;
}
