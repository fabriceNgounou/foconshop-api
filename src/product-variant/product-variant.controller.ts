import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Param,
  Body,
  Req,
  UseGuards,
} from '@nestjs/common';

import { ProductVariantService } from './product-variant.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { VendorApprovedGuard } from '../vendor/guards/vendor-approved.guard';
import { shopAccess } from '../common/shop-access';
import { CreateProductVariantDto } from './dto/create-product-variant.dto';
import { UpdateProductVariantDto } from './dto/update-product-variant.dto';

@Controller('products/:productId/variants')
export class ProductVariantController {
  constructor(private readonly service: ProductVariantService) {}

  /* 🔓 PUBLIC – LIST VARIANTS */
  @Get()
  findByProduct(@Param('productId') productId: string) {
    return this.service.findByProduct(Number(productId));
  }

  /* 🔐 VENDOR – CREATE VARIANT */
  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Post()
  create(
    @Param('productId') productId: string,
    @Body() dto: CreateProductVariantDto,
    @Req() req: any,
  ) {
    return this.service.create(Number(productId), shopAccess(req.user), dto);
  }

  /* 🔐 VENDOR – UPDATE VARIANT */
  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Patch(':variantId')
  update(
    @Param('variantId') variantId: string,
    @Body() dto: UpdateProductVariantDto,
    @Req() req: any,
  ) {
    return this.service.update(Number(variantId), shopAccess(req.user), dto);
  }

  /* 🔐 VENDOR – DELETE VARIANT */
  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Delete(':variantId')
  remove(@Param('variantId') variantId: string, @Req() req: any) {
    return this.service.remove(Number(variantId), shopAccess(req.user));
  }
}
