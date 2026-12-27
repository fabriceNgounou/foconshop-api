import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  ParseIntPipe,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { shopAccess } from '../common/shop-access';
import { VendorApprovedGuard } from '../vendor/guards/vendor-approved.guard';
import { PromotionService } from './promotion.service';
import { CreatePromotionDto } from './dto/create-promotion.dto';
import { UpdatePromotionDto } from './dto/update-promotion.dto';

@Controller('promotions')
export class PromotionController {
  constructor(private promotionService: PromotionService) {}

  @Get()
  async findAll() {
    return await this.promotionService.findAll();
  }

  @Get(':id')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    return await this.promotionService.findOne(id);
  }

  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Post()
  async create(@Body() dto: CreatePromotionDto, @Req() req: any) {
    return await this.promotionService.create(dto, shopAccess(req.user));
  }

  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Put(':id')
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePromotionDto,
    @Req() req: any,
  ) {
    return await this.promotionService.update(id, dto, shopAccess(req.user));
  }

  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return await this.promotionService.remove(id, shopAccess(req.user));
  }
}
