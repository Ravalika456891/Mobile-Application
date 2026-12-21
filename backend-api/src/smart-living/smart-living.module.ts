import { Module } from '@nestjs/common';
import { SmartLivingController } from './smart-living.controller';
import { SmartLivingService } from './smart-living.service';

@Module({
  controllers: [SmartLivingController],
  providers: [SmartLivingService],
})
export class SmartLivingModule {}
