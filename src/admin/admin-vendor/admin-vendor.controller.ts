import {
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { AccountsService } from '../accounts/accounts.service';

@Controller('admin/vendors')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class AdminVendorsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  findAll() {
    return this.accounts.findAllVendors();
  }

  @Get(':vendorId/kyc-documents')
  getVendorKycDocuments(@Param('vendorId', ParseIntPipe) vendorId: number) {
    return this.accounts.getVendorKycDocuments(vendorId);
  }

  @Delete(':vendorId')
  remove(@Param('vendorId', ParseIntPipe) vendorId: number) {
    return this.accounts.deleteVendor(vendorId);
  }
}
