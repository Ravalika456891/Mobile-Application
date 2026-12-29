import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CatalogService } from './catalog.service';

@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  @Get('categories')
  @Header('Cache-Control', 'no-store')
  listCategories() {
    return this.catalogService.listCategories();
  }

  @Get('coupons')
  @Header('Cache-Control', 'no-store')
  listCoupons() {
    return this.catalogService.listActiveCoupons();
  }

  @Get('products')
  @Header('Cache-Control', 'no-store')
  listProducts(
    @Query('categoryId') categoryId?: string,
    @Query('category') category?: string,
    @Query('department') department?: string,
    @Query('departmentId') departmentId?: string,
    @Query('subcategory') subcategory?: string,
    @Query('subcategoryId') subcategoryId?: string,
    @Query('q') q?: string,
    @Query('search') search?: string,
    @Query('collectionSlug') collectionSlug?: string,
    @Query('minPricePaise') minPricePaise?: string,
    @Query('maxPricePaise') maxPricePaise?: string,
    @Query('inStockOnly') inStockOnly?: string,
    @Query('sort') sort?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string
  ) {
    return this.catalogService.listProducts({
      categoryId,
      category,
      department,
      departmentId,
      subcategory,
      subcategoryId,
      q: q || search,
      collectionSlug,
      minPricePaise: minPricePaise ? Number(minPricePaise) : undefined,
      maxPricePaise: maxPricePaise ? Number(maxPricePaise) : undefined,
      inStockOnly: inStockOnly === 'true',
      sort,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('products/:id')
  getProduct(@Param('id') id: string) {
    return this.catalogService.getProductById(id);
  }

  @Get('products/:id/compare')
  compareProduct(@Param('id') id: string) {
    return this.catalogService.compareProduct(id);
  }

  @Get('search')
  @Header('Cache-Control', 'no-store')
  search(
    @Query('q') q = '',
    @Query('barcode') barcode?: string,
    @Query('categoryId') categoryId?: string,
    @Query('category') category?: string,
    @Query('department') department?: string,
    @Query('departmentId') departmentId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string
  ) {
    return this.catalogService.search(q, {
      barcode,
      categoryId: categoryId || category,
      department: departmentId || department,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }
}
