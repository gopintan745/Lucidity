import { Controller, Get } from '@nestjs/common';

@Controller()
export class HealthController {
  @Get('health')
  getHealth(): { readonly status: 'ok'; readonly service: 'api' } {
    return { status: 'ok', service: 'api' };
  }
}
