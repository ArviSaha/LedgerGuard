import bcrypt from 'bcryptjs';
import { type Connection, Types } from 'mongoose';
import { getTenantModel, type TenantDocument } from '../tenants/tenant.model.js';
import {
  AuthenticationError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../utils/errors.js';
import type { JwtService } from './jwt.service.js';
import {
  getUserModel,
  type TenantMemberRole,
  type UserDocument,
  type UserRole,
} from './user.model.js';

export interface CreateUserInput {
  email: string;
  password: string;
  name: string;
  role: UserRole;
  tenantMemberships?: Array<{ tenantId: string; role: TenantMemberRole }>;
}

export interface SafeUserDto {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: string;
  tenantMemberships: Array<{ tenantId: string; role: TenantMemberRole }>;
}

export interface LoginInput {
  email: string;
  password: string;
  tenantSlug?: string;
}

export interface AuthTokenResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: number;
  user: SafeUserDto;
  tenant: {
    id: string;
    slug: string;
    name: string;
    databaseName: string;
  } | null;
}

function toSafeUserDto(user: UserDocument): SafeUserDto {
  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
    tenantMemberships: user.tenantMemberships.map((m) => ({
      tenantId: m.tenantId.toString(),
      role: m.role,
    })),
  };
}

function assertTenantOperational(tenant: TenantDocument): void {
  if (tenant.status !== 'active' || tenant.dbStatus !== 'provisioned') {
    throw new ForbiddenError(
      `Tenant "${tenant.slug}" is not active (status=${tenant.status}, dbStatus=${tenant.dbStatus})`,
      'TENANT_INACTIVE'
    );
  }
}

export async function hashPassword(plainPassword: string, bcryptRounds: number): Promise<string> {
  if (bcryptRounds < 12) {
    throw new ValidationError('BCRYPT_ROUNDS must be at least 12');
  }
  return bcrypt.hash(plainPassword, bcryptRounds);
}

export async function verifyPassword(plainPassword: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plainPassword, hash);
}

export async function createUser(
  controlConn: Connection,
  input: CreateUserInput,
  bcryptRounds: number
): Promise<SafeUserDto> {
  const User = getUserModel(controlConn);
  const Tenant = getTenantModel(controlConn);
  const normalizedEmail = input.email.trim().toLowerCase();

  const existing = await User.findOne({ email: normalizedEmail }).lean();
  if (existing !== null) {
    throw new ConflictError(`User with email "${normalizedEmail}" already exists`);
  }

  const memberships: Array<{ tenantId: Types.ObjectId; role: TenantMemberRole }> = [];
  for (const membership of input.tenantMemberships ?? []) {
    if (!Types.ObjectId.isValid(membership.tenantId)) {
      throw new ValidationError(`Invalid tenantId in membership: "${membership.tenantId}"`);
    }
    const tenantExists = await Tenant.exists({ _id: membership.tenantId });
    if (tenantExists === null) {
      throw new NotFoundError(`Tenant "${membership.tenantId}" not found`, 'TENANT_NOT_FOUND');
    }
    memberships.push({
      tenantId: new Types.ObjectId(membership.tenantId),
      role: membership.role,
    });
  }

  const passwordHash = await hashPassword(input.password, bcryptRounds);
  const created = await User.create({
    email: normalizedEmail,
    passwordHash,
    name: input.name.trim(),
    role: input.role,
    tenantMemberships: memberships,
    status: 'active',
  });

  return toSafeUserDto(created);
}

async function resolveLoginTenantContext(
  controlConn: Connection,
  user: UserDocument,
  requestedSlug?: string
): Promise<{ tenant: TenantDocument | null; effectiveRole: UserRole }> {
  const Tenant = getTenantModel(controlConn);

  if (requestedSlug !== undefined) {
    const slug = requestedSlug.trim().toLowerCase();
    const tenant = await Tenant.findOne({ slug });
    if (tenant === null) {
      throw new NotFoundError(`Tenant "${slug}" not found`, 'TENANT_NOT_FOUND');
    }

    assertTenantOperational(tenant);

    if (user.role === 'super_admin') {
      return { tenant, effectiveRole: 'super_admin' };
    }

    const membership = user.tenantMemberships.find((m) => m.tenantId.equals(tenant._id));
    if (membership === undefined) {
      throw new ForbiddenError(
        `User is not authorized for tenant "${slug}"`,
        'TENANT_ACCESS_DENIED'
      );
    }

    return { tenant, effectiveRole: membership.role };
  }

  if (user.role === 'super_admin' && user.tenantMemberships.length === 0) {
    return { tenant: null, effectiveRole: 'super_admin' };
  }

  if (user.tenantMemberships.length === 0) {
    throw new ForbiddenError('User has no assigned tenant membership', 'NO_TENANT_MEMBERSHIP');
  }

  if (user.tenantMemberships.length > 1) {
    throw new ValidationError('tenantSlug is required when user belongs to multiple tenants');
  }

  const soleMembership = user.tenantMemberships[0];
  if (soleMembership === undefined) {
    throw new ForbiddenError('User has no assigned tenant membership', 'NO_TENANT_MEMBERSHIP');
  }

  const tenant = await Tenant.findById(soleMembership.tenantId);
  if (tenant === null) {
    throw new NotFoundError('Assigned tenant not found', 'TENANT_NOT_FOUND');
  }

  assertTenantOperational(tenant);
  return { tenant, effectiveRole: soleMembership.role };
}

export async function loginUser(
  controlConn: Connection,
  jwtService: JwtService,
  input: LoginInput
): Promise<AuthTokenResponse> {
  const User = getUserModel(controlConn);
  const normalizedEmail = input.email.trim().toLowerCase();

  const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');
  if (user === null) {
    throw new AuthenticationError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const passwordValid = await verifyPassword(input.password, user.passwordHash);
  if (!passwordValid) {
    throw new AuthenticationError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  if (user.status !== 'active') {
    throw new ForbiddenError('User account is disabled', 'ACCOUNT_DISABLED');
  }

  const { tenant, effectiveRole } = await resolveLoginTenantContext(
    controlConn,
    user,
    input.tenantSlug
  );

  const tenantId = tenant !== null ? tenant._id.toString() : null;
  const userId = user._id.toString();

  const accessToken = jwtService.signAccessToken({
    userId,
    email: user.email,
    role: effectiveRole,
    globalRole: user.role,
    tenantId,
  });

  const refreshToken = jwtService.signRefreshToken({ userId, tenantId });

  return {
    accessToken,
    refreshToken,
    tokenType: 'Bearer',
    expiresInSeconds: jwtService.accessExpirySeconds,
    user: toSafeUserDto(user),
    tenant:
      tenant !== null
        ? {
            id: tenant._id.toString(),
            slug: tenant.slug,
            name: tenant.name,
            databaseName: tenant.databaseName,
          }
        : null,
  };
}

export async function refreshAccessToken(
  controlConn: Connection,
  jwtService: JwtService,
  refreshToken: string
): Promise<AuthTokenResponse> {
  const payload = jwtService.verifyRefreshToken(refreshToken);

  if (!Types.ObjectId.isValid(payload.sub)) {
    throw new AuthenticationError('Invalid refresh token subject', 'INVALID_TOKEN');
  }

  const User = getUserModel(controlConn);
  const user = await User.findById(payload.sub);
  if (user === null || user.status !== 'active') {
    throw new AuthenticationError('User account unavailable or disabled', 'UNAUTHENTICATED');
  }

  let tenant: TenantDocument | null = null;
  let effectiveRole: UserRole = user.role;

  if (payload.tenantId !== null) {
    if (!Types.ObjectId.isValid(payload.tenantId)) {
      throw new AuthenticationError('Invalid tenant reference in token', 'INVALID_TOKEN');
    }
    const Tenant = getTenantModel(controlConn);
    tenant = await Tenant.findById(payload.tenantId);
    if (tenant === null) {
      throw new NotFoundError('Tenant not found', 'TENANT_NOT_FOUND');
    }
    assertTenantOperational(tenant);

    if (user.role !== 'super_admin') {
      const membership = user.tenantMemberships.find((m) => m.tenantId.equals(tenant!._id));
      if (membership === undefined) {
        throw new ForbiddenError('Tenant membership revoked', 'TENANT_MEMBERSHIP_REVOKED');
      }
      effectiveRole = membership.role;
    }
  } else if (user.role !== 'super_admin') {
    throw new ForbiddenError('Non-admin accounts require tenant context', 'TENANT_CONTEXT_REQUIRED');
  }

  const userId = user._id.toString();
  const tenantId = tenant !== null ? tenant._id.toString() : null;

  const accessToken = jwtService.signAccessToken({
    userId,
    email: user.email,
    role: effectiveRole,
    globalRole: user.role,
    tenantId,
  });

  const nextRefreshToken = jwtService.signRefreshToken({ userId, tenantId });

  return {
    accessToken,
    refreshToken: nextRefreshToken,
    tokenType: 'Bearer',
    expiresInSeconds: jwtService.accessExpirySeconds,
    user: toSafeUserDto(user),
    tenant:
      tenant !== null
        ? {
            id: tenant._id.toString(),
            slug: tenant.slug,
            name: tenant.name,
            databaseName: tenant.databaseName,
          }
        : null,
  };
}

export async function getUserProfile(
  controlConn: Connection,
  userId: string
): Promise<SafeUserDto> {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AuthenticationError('Invalid user identifier', 'INVALID_TOKEN');
  }

  const User = getUserModel(controlConn);
  const user = await User.findById(userId);
  if (user === null || user.status !== 'active') {
    throw new AuthenticationError('User account not found or disabled', 'UNAUTHENTICATED');
  }

  return toSafeUserDto(user);
}
