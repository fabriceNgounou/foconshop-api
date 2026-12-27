import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ReturnStatus } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
} from 'class-validator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { ProductService } from '../../product/product.service';
import { ReturnsService } from '../../returns/returns.service';
import { ReviewsService } from '../../review/review.service';

class DeleteProductsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  ids: number[];
}

class UpdateReturnDto {
  @IsEnum(ReturnStatus, { message: 'Statut de retour invalide' })
  status: ReturnStatus;
}

/** Produits (même masqués), avis et retours de toute la boutique. */
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class AdminContentController {
  constructor(
    private readonly products: ProductService,
    private readonly reviews: ReviewsService,
    private readonly returns: ReturnsService,
  ) {}

  @Get('products')
  findProducts() {
    return this.products.findAllPublic(true);
  }

  @Post('products/delete')
  async deleteProducts(@Body() dto: DeleteProductsDto) {
    const ids = [...new Set(dto.ids)];
    for (const id of ids) await this.products.remove(id, 'ANY');
    return { deleted: ids.length };
  }

  @Get('reviews')
  findReviews() {
    return this.reviews.findAll();
  }

  @Delete('reviews/:id')
  deleteReview(@Param('id', ParseIntPipe) id: number) {
    return this.reviews.deleteReview(null, id);
  }

  @Get('returns')
  findReturns() {
    return this.returns.findAll();
  }

  @Patch('returns/:id/status')
  updateReturn(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateReturnDto,
  ) {
    return this.returns.updateStatus(id, dto.status);
  }
}
