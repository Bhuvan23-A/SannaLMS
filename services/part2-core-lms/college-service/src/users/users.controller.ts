import { Controller, Get, Post, Delete, Body, Param, Query, Req, UseGuards, ForbiddenException } from '@nestjs/common';
import { UsersService } from './users.service';
import { RolesGuard, Roles } from '../roles.guard';

@Controller('api/v1')
@UseGuards(RolesGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  // Bulk user import: creates Keycloak users + LMS user records (+ college links)
  @Post('users/bulk-import')
  @Roles('SUPER_ADMIN', 'COLLEGE_ADMIN')
  bulkImport(@Body() body: any, @Req() req: any) {
    return this.usersService.bulkImport(body);
  }

  // List users for management screens + notification targeting.
  // Filters: ?college_id=&role=&tenant_id=&department=&branch=&year=
  @Get('users')
  @Roles('SUPER_ADMIN', 'COLLEGE_ADMIN', 'PRIMARY_TRAINER', 'TEACHING_ASSISTANT')
  listUsers(@Query() query: any, @Req() req: any) {
    const isSuperAdmin = req.user?.roles?.includes('superadmin');
    // College admins and trainers can only list users inside their own tenant.
    const tenantId = isSuperAdmin ? (query.tenant_id || undefined) : (req.user?.tenantId || query.tenant_id || undefined);
    return this.usersService.listUsers({
      college_id: query.college_id || undefined,
      role: query.role || undefined,
      tenant_id: tenantId,
      department: query.department || undefined,
      branch: query.branch || undefined,
      year: query.year || undefined,
    });
  }

  // Assign a college admin to an existing college (creates the Keycloak user if needed)
  @Post('colleges/:id/admin')
  @Roles('SUPER_ADMIN')
  async assignAdmin(@Param('id') id: string, @Body() body: any) {
    return this.usersService.assignCollegeAdminById(id, body);
  }

  // Self-service: change password for the currently authenticated user
  @Post('users/change-password')
  @Roles('STUDENT', 'PRIMARY_TRAINER', 'TEACHING_ASSISTANT', 'COLLEGE_ADMIN', 'SUPER_ADMIN')
  changePassword(@Body() body: { current_password?: string; new_password?: string; password?: string }, @Req() req: any) {
    const newPass = body.new_password || body.password || '';
    const userId = req.user?.id || req.user?.sub;
    return this.usersService.changePassword(userId, newPass);
  }

  // Admin action: College Admin, Super Admin, or Trainer resets a student or user password
  @Post('users/:id/reset-password')
  @Roles('SUPER_ADMIN', 'COLLEGE_ADMIN', 'PRIMARY_TRAINER')
  resetUserPassword(@Param('id') id: string, @Body() body: { password?: string; new_password?: string }) {
    const newPass = body.new_password || body.password;
    return this.usersService.adminResetPassword(id, newPass);
  }

  // Admin action: Super Admin or College Admin changes a user's role (e.g. promote Student to Trainer)
  @Post('users/:id/role')
  @Roles('SUPER_ADMIN', 'COLLEGE_ADMIN')
  changeUserRole(@Param('id') id: string, @Body() body: { role: string }) {
    return this.usersService.changeUserRole(id, body.role);
  }

  // Admin action: Super Admin or College Admin permanently deletes a user
  @Delete('users/:id')
  @Roles('SUPER_ADMIN', 'COLLEGE_ADMIN')
  deleteUser(@Param('id') id: string, @Req() req: any) {
    const roles: string[] = Array.isArray(req.user?.roles) ? req.user.roles : [];
    const isSuperAdmin = roles.some((r) => ['superadmin', 'SUPER_ADMIN'].includes(r));
    return this.usersService.deleteUser(id, {
      userId: req.user?.id || req.user?.sub || '',
      tenantId: req.user?.tenantId || '',
      isSuperAdmin,
    });
  }

  // Student / User self-service password recovery
  @Post('users/forgot-password')
  forgotPassword(@Body() body: { email?: string; username?: string; identifier?: string; phone?: string; new_password?: string }) {
    return this.usersService.forgotPassword(body);
  }
}
