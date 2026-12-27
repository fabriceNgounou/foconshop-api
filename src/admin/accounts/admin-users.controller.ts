import {
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { AccountsService } from './accounts.service';

@Controller('admin/users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class AdminUsersController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  findAll() {
    return this.accounts.findAllUsers();
  }

  @Get('admins')
  listAdmins() {
    return this.accounts.listAdmins();
  }

  @Patch(':id/make-admin')
  makeAdmin(@Param('id', ParseIntPipe) id: number) {
    return this.accounts.makeAdmin(id);
  }

  @Patch(':id/remove-admin')
  removeAdmin(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.accounts.removeAdmin(id, req.user.sub);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.accounts.deleteUser(id, req.user.sub);
  }
}
