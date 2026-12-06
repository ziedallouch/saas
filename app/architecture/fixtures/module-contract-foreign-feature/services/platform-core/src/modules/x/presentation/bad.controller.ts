import { Controller } from '@nestjs/common';
import { RequireFeature } from '@erp/nest-platform';

@Controller('x')
@RequireFeature('crm.lead')
export class BadController {}
