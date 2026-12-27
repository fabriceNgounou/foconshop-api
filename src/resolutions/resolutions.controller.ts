import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { ResolutionsService } from './resolutions.service';
import { CreateResolutionDto } from './dto/create-resolution.dto';

@Controller('resolutions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class ResolutionsController {
  constructor(private readonly resolutionsService: ResolutionsService) {}

  /**
   * ➕ Créer une résolution
   */
  @Post()
  create(@Body() dto: CreateResolutionDto) {
    return this.resolutionsService.create(dto.disputeId, dto.type, dto.note);
  }

  /**
   * 🔍 Résolution d’un litige
   */
  @Get(':disputeId')
  findOne(@Param('disputeId', ParseIntPipe) disputeId: number) {
    return this.resolutionsService.findByDispute(disputeId);
  }
}
