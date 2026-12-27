// src/product/product.controller.ts
import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  ParseBoolPipe,
  ParseIntPipe,
  Body,
  Req,
  UseGuards,
} from '@nestjs/common';

import { ProductService } from './product.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PLACES } from '../common/gabon';
import { shopAccess } from '../common/shop-access';
import { VendorApprovedGuard } from '../vendor/guards/vendor-approved.guard';

@Controller('products')
export class ProductController {
  constructor(private readonly productService: ProductService) {}

  /* ===========================
     🔓 PUBLIC – LIST PRODUCTS
     =========================== */
  @Get()
  async findAllPublic() {
    return this.productService.findAllPublic();
  }

  /** Quartiers de Libreville et villes où l'on peut livrer. */
  @Get('delivery-places')
  deliveryPlaces() {
    return PLACES;
  }

  /* ===========================
     🔓 PUBLIC – PRODUCT DETAIL (SLUG)
     =========================== */
  @Get('slug/:slug')
  async findOnePublicBySlug(@Param('slug') slug: string) {
    return this.productService.findOnePublicBySlug(slug);
  }

  /* ===========================
     🔓 PUBLIC – PRODUCT DETAIL (ID)
     =========================== */
  @Get(':id')
  async findOnePublic(@Param('id', ParseIntPipe) id: number) {
    return this.productService.findOnePublic(id);
  }

  /* ===========================
     🔐 VENDOR (APPROVED) – CREATE
     =========================== */
  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Post()
  async create(@Body() dto: CreateProductDto, @Req() req: any) {
    return this.productService.createFor(req.user, dto);
  }

  /* ===========================
     🔐 VENDOR – MY PRODUCTS
     =========================== */
  @UseGuards(JwtAuthGuard)
  @Get('my/products')
  async findMyProducts(@Req() req: any) {
    return this.productService.findMyProducts(req.user.vendorId);
  }

  /* ===========================
     🔐 VENDOR (APPROVED) – UPDATE
     =========================== */
  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Patch(':id')
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductDto,
    @Req() req: any,
  ) {
    return this.productService.update(id, shopAccess(req.user), dto);
  }

  /* ===========================
     🔐 VENDOR (APPROVED) – DELETE
     =========================== */
  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.productService.remove(id, shopAccess(req.user));
  }

  @UseGuards(JwtAuthGuard, VendorApprovedGuard)
  @Patch(':id/status')
  async changeStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body('isActive', ParseBoolPipe) isActive: boolean,
    @Req() req: any,
  ) {
    return this.productService.toggleActiveStatus(
      id,
      shopAccess(req.user),
      isActive,
    );
  }
}
