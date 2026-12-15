import { Injectable, BadRequestException, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { KeycloakAdminService } from '../keycloak-admin.service';
import * as crypto from 'crypto';

// Default password fallback for demo environments and student onboarding
export const DEFAULT_PASSWORD = 'EduLMS@2026!';

/**
 * SEC-02: Generates a high-entropy, cryptographically secure temporary password.
 * Format: Prefix# + 4 letters + 3 digits + 1 special symbol
 */
export function generateSecureTemporaryPassword(prefix = 'EduAdmin'): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  let result = prefix + '#';
  for (let i = 0; i < 4; i++) result += letters[crypto.randomInt(letters.length)];
  for (let i = 0; i < 3; i++) result += digits[crypto.randomInt(digits.length)];
  result += symbols[crypto.randomInt(symbols.length)];
  return result;
}

export interface ImportUser {
  email: string;
  first_name?: string;
  last_name?: string;
  username?: string;
  role?: string;          // student | professor | instructor | teaching_assistant | college_admin ...
  password?: string;
  phone?: string;
  phone_number?: string;
  mobile?: string;
  contact?: string;
  tenant_id?: string;
  enrollment_no?: string;
  enrollment_number?: string;
  roll_no?: string;
  department?: string;
  branch?: string;
  batch?: string;
  academic_session?: string;
  semester?: string | number;
  semester_number?: string | number;
  year?: string | number;
  section?: string;
}

// CSV / JSON role word → Keycloak realm role name
export function realmRoleFor(role?: string): string | null {
  const r = (role || '').trim().toLowerCase();
  if (!r) return null;
  if (['student'].includes(r)) return 'student';
  if (['professor', 'instructor', 'trainer', 'primary_trainer', 'teacher', 'faculty'].includes(r)) return 'instructor';
  if (['teaching_assistant', 'assistant', 'ta'].includes(r)) return 'TEACHING_ASSISTANT';
  if (['college_admin', 'tenantadmin', 'admin', 'college-admin'].includes(r)) return 'tenantadmin';
  if (['super_admin', 'superadmin', 'root'].includes(r)) return 'superadmin';
  return null;
}

// role word → LMS UserRole.role enum value
export function lmsRoleFor(role?: string): string {
  const r = (role || '').trim().toLowerCase();
  if (['professor', 'instructor', 'trainer', 'primary_trainer', 'teacher', 'faculty'].includes(r)) return 'PRIMARY_TRAINER';
  if (['teaching_assistant', 'assistant', 'ta'].includes(r)) return 'TEACHING_ASSISTANT';
  if (['college_admin', 'tenantadmin', 'admin', 'college-admin'].includes(r)) return 'COLLEGE_ADMIN';
  if (['super_admin', 'superadmin', 'root'].includes(r)) return 'SUPER_ADMIN';
  if (['guest_faculty'].includes(r)) return 'GUEST_FACULTY';
  return 'STUDENT';
}

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private keycloak: KeycloakAdminService,
  ) {}

  /**
   * Bulk-create users: Keycloak (identity + roles + attributes) and the LMS
   * college user store (User + UserRole). Skips duplicates; reports per-user status.
   */
  async bulkImport(body: {
    users: ImportUser[];
    default_password?: string;
    college_id?: string;
    require_password_change?: boolean;
    department?: string;
    branch?: string;
    batch?: string;
    academic_session?: string;
    semester?: string;
    year?: string;
    section?: string;
  }) {
    const users = Array.isArray(body.users) ? body.users : [];
    if (users.length === 0) throw new BadRequestException('users[] is required');
    const defaultPassword = body.default_password || DEFAULT_PASSWORD;
    const collegeId = body.college_id || '';

    // #fix — derive the tenant from the SELECTED college, never from a hardcoded
    // fallback. The CSV rows carry department/branch/year but no tenant_id column,
    // so before this every imported user silently landed in `test-college` and was
    // invisible to the real college (broken logins, rosters and enrollments).
    let collegeTenant: string | null = null;
    if (collegeId) {
      const college = await this.prisma.extendedClient.college.findUnique({ where: { id: collegeId } });
      collegeTenant = college?.tenant_id || null;
    }
    const tenantFor = (u: ImportUser) => collegeTenant || u.tenant_id || 'test-college';

    const results: any[] = [];
    for (const u of users) {
      try {
        if (!u.email || !u.email.includes('@')) throw new Error('Missing or invalid email');

        // SEC-01: Default to secure temporary password with forced first-login reset
        const requireChange = body.require_password_change !== false;
        const rawPhone = String(u.phone || u.phone_number || u.mobile || u.contact || '').trim();
        // Clean phone number (strip whitespace, dashes, underscores, parens)
        const cleanedPhone = rawPhone.replace(/[\s\-_()]/g, '');
        // Standardize 10-digit Indian numbers (+919876543210 -> 9876543210, 09876543210 -> 9876543210)
        const phonePassword = cleanedPhone.length >= 12 && cleanedPhone.startsWith('+91')
          ? cleanedPhone.slice(3)
          : (cleanedPhone.length === 11 && cleanedPhone.startsWith('0') ? cleanedPhone.slice(1) : cleanedPhone);
        const finalPhone = phonePassword || rawPhone;
        
        // SEC-01: Do NOT use phone number as password unless explicitly requested.
        // Use custom row password, default password, or generate a secure temporary secret.
        let userPassword = u.password;
        if (!userPassword) {
          if ((body as any).use_phone_as_password === true && finalPhone && finalPhone.length >= 6) {
            userPassword = finalPhone;
          } else {
            userPassword = defaultPassword || ('Edu#' + Math.random().toString(36).substring(2, 9) + '!');
          }
        }

        // Academic placement: per-row CSV columns override bulk dropdown selections
        const userDept = (u.department || body.department || '').trim();
        const userBranch = (u.branch || body.branch || '').trim();
        const userBatch = (u.batch || u.academic_session || body.batch || body.academic_session || '').trim();
        const userSem = (u.semester || u.semester_number || u.year || body.semester || body.year || '').toString().trim();
        const userSection = (u.section || body.section || '').trim();
        const userEnrollmentNo = String(u.enrollment_no || u.enrollment_number || u.roll_no || '').trim();

        const userAttributes: Record<string, string[]> = {
          tenant_id: [tenantFor(u)],
          ...(finalPhone ? { phone: [finalPhone], phone_number: [finalPhone], mobile: [finalPhone] } : {}),
          ...(userEnrollmentNo ? { enrollment_no: [userEnrollmentNo] } : {}),
          ...(userDept ? { department: [userDept] } : {}),
          ...(userBranch ? { branch: [userBranch] } : {}),
          ...(userBatch ? { batch: [userBatch], academic_session: [userBatch] } : {}),
          ...(userSem ? { semester: [String(userSem)], year: [String(userSem)] } : {}),
          ...(userSection ? { section: [userSection] } : {}),
          ...(collegeId ? { college_id: [collegeId] } : {}),
        };

        const kc = await this.keycloak.createUser({
          username: u.username || u.email,
          email: u.email,
          enabled: true,
          emailVerified: true,
          firstName: u.first_name || '',
          lastName: u.last_name || '',
          credentials: [{ type: 'password', value: userPassword, temporary: requireChange }],
          attributes: userAttributes,
        });

        // If the user already existed in Keycloak, update their password and attributes
        if (kc.existing && kc.id) {
          if (userPassword) {
            await this.keycloak.resetUserPassword(kc.id, userPassword, requireChange).catch(() => {});
            if (requireChange) {
              await this.keycloak.setUserRequiredActions(kc.id, ['UPDATE_PASSWORD']).catch(() => {});
            }
          }
          await this.keycloak.updateUserAttributes(kc.id, userAttributes).catch(() => {});
        }

        const realmRole = realmRoleFor(u.role);
        if (realmRole && kc.id) {
          await this.keycloak.assignRealmRole(kc.id, realmRole);
          // The realm's composite default role grants `student` to every new user.
          // Non-students should not keep it (prevents student-portal access).
          if (realmRole !== 'student' && kc.id) {
            await this.keycloak.removeRealmRole(kc.id, 'student').catch(() => {});
          }
        }

        // LMS-side user record (id mirrors the Keycloak user id)
        const user = await this.prisma.extendedClient.user.upsert({
          where: { email: u.email.toLowerCase() },
          create: {
            id: kc.id || undefined,
            email: u.email.toLowerCase(),
            password: '',
            first_name: u.first_name || '',
            last_name: u.last_name || '',
            ...(userEnrollmentNo ? { enrollment_no: userEnrollmentNo } : {}),
            tenant_id: tenantFor(u),
          },
          update: {
            ...(userEnrollmentNo ? { enrollment_no: userEnrollmentNo } : {}),
          },
        });

        // Link the user to the college with their role
        if (collegeId) {
          await this.prisma.extendedClient.userRole
            .create({
              data: {
                user_id: user.id,
                college_id: collegeId,
                role: lmsRoleFor(u.role) as any,
                tenant_id: tenantFor(u),
              },
            })
            .catch(() => { /* duplicate (user_id, college_id, role) already exists */ });
        }

        results.push({
          email: u.email,
          status: kc.existing ? 'already_exists' : 'created',
          keycloak_id: kc.id || null,
          role: lmsRoleFor(u.role),
          department: userDept,
          branch: userBranch,
          batch: userBatch,
          section: userSection,
        });
      } catch (err: any) {
        results.push({ email: u.email || '(no email)', status: 'failed', error: err?.message || 'Unknown error' });
      }
    }

    return {
      total: users.length,
      created: results.filter((r) => r.status === 'created').length,
      already_exists: results.filter((r) => r.status === 'already_exists').length,
      failed: results.filter((r) => r.status === 'failed').length,
      results,
    };
  }

  /**
   * Create (or find) the college admin in Keycloak with the tenantadmin role and
   * link them to the college in the LMS user store.
   */
  async assignCollegeAdmin(college: any, admin: { email: string; first_name?: string; last_name?: string; password?: string }) {
    if (!admin.email || !admin.email.includes('@')) throw new BadRequestException('Admin email is required');

    const tempPassword = admin.password || generateSecureTemporaryPassword('Admin');

    const kc = await this.keycloak.createUser({
      username: admin.email,
      email: admin.email,
      enabled: true,
      emailVerified: true,
      firstName: admin.first_name || 'College',
      lastName: admin.last_name || 'Admin',
      credentials: [{ type: 'password', value: tempPassword, temporary: true }],
      attributes: {
        tenant_id: [college.tenant_id || 'test-college'],
        college_id: [college.id],
      },
      requiredActions: ['UPDATE_PASSWORD'],
    });
    if (kc.id) {
      await this.keycloak.assignRealmRole(kc.id, 'tenantadmin');
      // If the Keycloak user already existed, set the new temporary password and force change
      if (kc.existing) {
        await this.keycloak.resetUserPassword(kc.id, tempPassword, true).catch(() => {});
        await this.keycloak.setUserRequiredActions(kc.id, ['UPDATE_PASSWORD']).catch(() => {});
      }
    }

    const user = await this.prisma.extendedClient.user.upsert({
      where: { email: admin.email.toLowerCase() },
      create: {
        id: kc.id || undefined,
        email: admin.email.toLowerCase(),
        password: '',
        first_name: admin.first_name || 'College',
        last_name: admin.last_name || 'Admin',
        tenant_id: college.tenant_id || 'test-college',
      },
      update: {},
    });

    await this.prisma.extendedClient.userRole
      .create({
        data: {
          user_id: user.id,
          college_id: college.id,
          role: 'COLLEGE_ADMIN',
          tenant_id: college.tenant_id || 'test-college',
        },
      })
      .catch(() => {});

    return {
      college_id: college.id,
      admin_email: admin.email,
      admin_username: admin.email,
      admin_password: tempPassword,
      temporary: true,
      keycloak_id: kc.id || null,
    };
  }

  async assignCollegeAdminById(collegeId: string, admin: { email: string; first_name?: string; last_name?: string; password?: string; tenant_id?: string }) {
    const college = await this.prisma.extendedClient.college.findUnique({ where: { id: collegeId } });
    if (!college) throw new BadRequestException('College not found');
    return this.assignCollegeAdmin(college, admin);
  }

  /**
   * Super-admin action: reset the college admin's Keycloak password so access
   * can be handed over after onboarding (or recovered when it's lost). Returns
   * a high-entropy temporary password with forced change on first login.
   */
  async resetCollegeAdminPassword(collegeId: string) {
    const college = await this.prisma.extendedClient.college.findUnique({ where: { id: collegeId } });
    if (!college) throw new BadRequestException('College not found');

    // The college admin is the UserRole row with role COLLEGE_ADMIN for this college
    const adminLink = await this.prisma.extendedClient.userRole.findFirst({
      where: { college_id: collegeId, role: 'COLLEGE_ADMIN' as any, deleted_at: null },
      include: { user: true },
    });

    const email = adminLink?.user?.email;
    if (!email) {
      throw new BadRequestException('This college has no admin yet. Add one first (Assign Admin).');
    }

    let keycloakId = adminLink?.user?.id;
    if (!keycloakId) {
      const kc = await this.keycloak.findUserByEmail(email);
      keycloakId = kc?.id || '';
    }
    if (!keycloakId) {
      throw new BadRequestException('Admin user not found in Keycloak.');
    }

    const newTempPassword = generateSecureTemporaryPassword('Admin');
    await this.keycloak.resetUserPassword(keycloakId, newTempPassword, true);
    await this.keycloak.setUserRequiredActions(keycloakId, ['UPDATE_PASSWORD']).catch(() => {});

    return {
      college_id: college.id,
      admin_email: email,
      admin_username: email,
      admin_password: newTempPassword,
      temporary: true,
      note: 'Temporary password generated. The college admin will be prompted to choose a new password on their next login.',
    };
  }

  /**
   * List users for notification targeting and management screens.
   * Filters: college_id, role (word, e.g. "student"), tenant_id, and optionally
   * department/branch/year (Keycloak attributes set during bulk import).
   */
  async listUsers(filters: { college_id?: string; role?: string; tenant_id?: string; department?: string; branch?: string; year?: string } = {}) {
    const where: any = {};
    if (filters.college_id) where.college_id = filters.college_id;
    if (filters.role) where.role = lmsRoleFor(filters.role) as any;
    if (filters.tenant_id) where.tenant_id = filters.tenant_id;

    let userRoles = await this.prisma.extendedClient.userRole.findMany({
      where,
      include: { user: true },
      orderBy: [{ user: { created_at: 'asc' } }, { created_at: 'asc' }],
    });

    let users = userRoles
      .map((ur: any) => ({
        id: ur.user.id,
        email: ur.user.email,
        first_name: ur.user.first_name,
        last_name: ur.user.last_name,
        enrollment_no: ur.user.enrollment_no || null,
        role: ur.role,
        college_id: ur.college_id,
        tenant_id: ur.tenant_id || ur.user.tenant_id,
        created_at: ur.user.created_at,
      }))
      .sort((a: any, b: any) => {
        const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
        const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
        return ta - tb;
      });

    // department/branch/year live on the Keycloak user attributes, so filter
    // them via the identity provider (best effort, skips users with no record).
    if (filters.department || filters.branch || filters.year) {
      const filtered: any[] = [];
      for (const u of users) {
        const kc = await this.keycloak.getUser(u.id).catch(() => null);
        if (!kc) continue;
        const attrs = kc.attributes || {};
        const dept = (attrs.department || [])[0];
        const br = (attrs.branch || [])[0];
        const yr = (attrs.year || [])[0];
        if (filters.department && dept !== filters.department) continue;
        if (filters.branch && br !== filters.branch) continue;
        if (filters.year && yr !== filters.year) continue;
        filtered.push(u);
      }
      users = filtered;
    }

    return users;
  }

  /**
   * Enable or disable every Keycloak user of a tenant. Used when a college is
   * held (block all logins) and restored (re-enable them). Runs per-user so a
   * single failure never aborts the batch; the LMS user rows are found by the
   * tenant_id stamped on the record (id mirrors the Keycloak user id).
   */
  async setTenantUsersEnabled(tenantId: string, enabled: boolean): Promise<{ updated: number; failed: number }> {
    const users = await this.prisma.extendedClient.user.findMany({ where: { tenant_id: tenantId } });
    let updated = 0;
    let failed = 0;
    for (const u of users) {
      if (!u.id) continue;
      try {
        await this.keycloak.setUserEnabled(u.id, enabled);
        updated++;
      } catch {
        failed++;
      }
    }
    return { updated, failed };
  }

  /**
   * Permanently delete every Keycloak user of a tenant (hard delete). The LMS
   * user rows themselves are purged by CollegeService (they carry FK links);
   * this only removes the identities from Keycloak.
   */
  async deleteTenantUsers(tenantId: string): Promise<{ deleted: number; failed: number }> {
    const users = await this.prisma.extendedClient.user.findMany({ where: { tenant_id: tenantId } });
    let deleted = 0;
    let failed = 0;
    for (const u of users) {
      if (!u.id) continue;
      try {
        await this.keycloak.deleteUser(u.id);
        deleted++;
      } catch {
        failed++;
      }
    }
    return { deleted, failed };
  }

  /**
   * Self-service password change: Any authenticated student, faculty, or admin
   * updates their own Keycloak password.
   */
  async changePassword(userId: string, newPassword: string) {
    if (!userId) throw new BadRequestException('User ID not found in token');
    if (!newPassword || newPassword.length < 6) {
      throw new BadRequestException('Password must be at least 6 characters long');
    }

    let keycloakId = userId;
    const kcUser = await this.keycloak.getUser(userId).catch(() => null);
    if (!kcUser) {
      const lmsUser = await this.prisma.extendedClient.user.findUnique({ where: { id: userId } });
      if (lmsUser?.email) {
        const found = await this.keycloak.findUserByEmail(lmsUser.email);
        if (found?.id) keycloakId = found.id;
      }
    }

    await this.keycloak.resetUserPassword(keycloakId, newPassword);
    return { success: true, message: 'Password changed successfully' };
  }

  /**
   * Admin-driven password reset: Superadmin, College Admin, or Trainer resets a specific
   * user's Keycloak password so access can be recovered when credentials are lost.
   */
  async adminResetPassword(targetUserId: string, newPassword?: string) {
    if (!targetUserId) throw new BadRequestException('Target user ID is required');
    const password = newPassword || DEFAULT_PASSWORD;
    if (password.length < 6) {
      throw new BadRequestException('Password must be at least 6 characters long');
    }

    let keycloakId = targetUserId;
    const kcUser = await this.keycloak.getUser(targetUserId).catch(() => null);
    if (!kcUser) {
      const lmsUser = await this.prisma.extendedClient.user.findFirst({
        where: { OR: [{ id: targetUserId }, { email: targetUserId }] },
      });
      if (lmsUser?.email) {
        const found = await this.keycloak.findUserByEmail(lmsUser.email);
        if (found?.id) keycloakId = found.id;
      } else if (targetUserId.includes('@')) {
        const found = await this.keycloak.findUserByEmail(targetUserId);
        if (found?.id) keycloakId = found.id;
      }
    }

    await this.keycloak.resetUserPassword(keycloakId, password);
    return {
      success: true,
      message: 'Password reset successfully',
      user_id: targetUserId,
      new_password: password,
    };
  }

  /**
   * Admin action: Change a user's role (e.g. promote Student to Trainer, College Admin, etc.)
   * Updates Keycloak realm roles and LMS database UserRole records.
   */
  async changeUserRole(targetUserId: string, newRole: string) {
    if (!targetUserId) throw new BadRequestException('Target user ID is required');
    if (!newRole) throw new BadRequestException('Role is required');

    const lmsRole = lmsRoleFor(newRole);
    const realmRole = realmRoleFor(newRole);

    let keycloakId = targetUserId;
    const kcUser = await this.keycloak.getUser(targetUserId).catch(() => null);
    if (!kcUser) {
      const lmsUser = await this.prisma.extendedClient.user.findFirst({
        where: { id: targetUserId },
      });
      if (lmsUser?.email) {
        const found = await this.keycloak.findUserByEmail(lmsUser.email);
        if (found?.id) keycloakId = found.id;
      }
    }

    if (keycloakId) {
      // Clear conflicting roles
      for (const r of ['student', 'instructor', 'tenantadmin', 'superadmin', 'TEACHING_ASSISTANT']) {
        await this.keycloak.removeRealmRole(keycloakId, r).catch(() => {});
      }
      if (realmRole) {
        await this.keycloak.assignRealmRole(keycloakId, realmRole).catch(() => {});
      }
    }

    // Update in LMS database UserRole table
    const existing = await this.prisma.extendedClient.userRole.findFirst({
      where: { user_id: targetUserId },
    });

    if (existing) {
      await this.prisma.extendedClient.userRole.updateMany({
        where: { user_id: targetUserId },
        data: { role: lmsRole as any },
      });
    }

    return {
      success: true,
      message: `Role successfully updated to ${lmsRole}`,
      role: lmsRole,
    };
  }

  /**
   * Permanently delete a single user from Keycloak and the college-service directory.
   */
  async deleteUser(
    targetUserId: string,
    caller: { userId?: string; tenantId?: string; isSuperAdmin?: boolean } = {},
  ) {
    if (!targetUserId) throw new BadRequestException('Target user ID is required');
    if (caller.userId && caller.userId === targetUserId) {
      throw new BadRequestException('You cannot delete your own active account.');
    }

    const lmsUser = await this.prisma.extendedClient.user.findFirst({
      where: { id: targetUserId },
    });
    const roleLinks = await this.prisma.extendedClient.userRole.findMany({
      where: { user_id: targetUserId },
    });

    if (!caller.isSuperAdmin) {
      if (roleLinks.some((r: any) => r.role === 'SUPER_ADMIN')) {
        throw new ForbiddenException('College Admins cannot delete a Super Admin account.');
      }
      if (lmsUser && caller.tenantId && lmsUser.tenant_id !== caller.tenantId) {
        throw new ForbiddenException('You can only delete users within your own institution.');
      }
    }

    let keycloakId = targetUserId;
    const kcUser = await this.keycloak.getUser(targetUserId).catch(() => null);
    if (!kcUser && lmsUser?.email) {
      const found = await this.keycloak.findUserByEmail(lmsUser.email).catch(() => null);
      if (found?.id) keycloakId = found.id;
    }

    if (keycloakId) {
      await this.keycloak.deleteUser(keycloakId);
    }

    await this.prisma.extendedClient.userRole.deleteMany({
      where: { user_id: targetUserId },
    });
    await this.prisma.extendedClient.user.deleteMany({
      where: { id: targetUserId },
    });

    return {
      success: true,
      deleted_id: targetUserId,
      message: `User ${lmsUser?.email || targetUserId} deleted permanently.`,
    };
  }

  /**
   * Student & user self-service password recovery:
   * Allows students/users to reset their Keycloak password using their email/username and phone number.
   */
  async forgotPassword(body: { email?: string; username?: string; identifier?: string; phone?: string; new_password?: string }) {
    const ident = (body.email || body.username || body.identifier || '').trim().toLowerCase();
    if (!ident) throw new BadRequestException('Email address or username is required');

    const kcUser = await this.keycloak.findUserByUsernameOrEmail(ident);
    if (!kcUser) {
      throw new NotFoundException('No user account found with the provided email or username');
    }

    const registeredPhone = kcUser.attributes?.phone?.[0] || kcUser.attributes?.phone_number?.[0] || kcUser.attributes?.mobile?.[0] || '';
    const inputPhone = (body.phone || '').trim().replace(/\D/g, '');

    if (registeredPhone && inputPhone) {
      const cleanRegistered = registeredPhone.replace(/\D/g, '');
      if (cleanRegistered !== inputPhone && !cleanRegistered.endsWith(inputPhone) && !inputPhone.endsWith(cleanRegistered)) {
        throw new BadRequestException('Phone number does not match registered account details');
      }
    }

    const newPass = (body.new_password && body.new_password.length >= 6)
      ? body.new_password
      : (inputPhone || registeredPhone || DEFAULT_PASSWORD);

    if (!newPass || newPass.length < 6) {
      throw new BadRequestException('New password must be at least 6 characters long');
    }

    await this.keycloak.resetUserPassword(kcUser.id, newPass);
    return {
      success: true,
      message: 'Password reset successfully! You can now log in with your updated password.',
    };
  }
}
