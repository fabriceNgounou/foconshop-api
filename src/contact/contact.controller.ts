import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OptionalJwtGuard } from '../auth/guards/optional-jwt.guard';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';
import { CreateContactDto } from './contact.dto';
import { ContactService } from './contact.service';

@Controller('contact')
export class ContactController {
  constructor(private readonly contactService: ContactService) {}

  @UseGuards(RateLimitGuard, OptionalJwtGuard)
  @RateLimit(10, 60 * 60)
  @Post()
  create(@Body() dto: CreateContactDto, @Req() req: any) {
    return this.contactService.create(dto, req.user?.sub ?? null);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  findMine(@Req() req: any) {
    return this.contactService.findMine(req.user.sub);
  }
}
