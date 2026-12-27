import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { LoyaltyService } from './loyalty.service';

@Controller('loyalty')
@UseGuards(JwtAuthGuard)
export class LoyaltyController {
  constructor(private readonly loyaltyService: LoyaltyService) {}

  @Get('wallet')
  getWallet(@Req() req: any) {
    return this.loyaltyService.getWallet(req.user.sub);
  }

  @Get('history')
  getHistory(@Req() req: any) {
    return this.loyaltyService.getHistory(req.user.sub);
  }
}
