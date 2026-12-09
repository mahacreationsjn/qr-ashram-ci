import { reportSummaryRoute } from '../handlers';

export async function GET(request: Request): Promise<Response> {
  return reportSummaryRoute(request);
}
