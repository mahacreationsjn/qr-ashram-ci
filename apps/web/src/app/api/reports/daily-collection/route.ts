import { reportDailyCollectionRoute } from '../handlers';

export async function GET(request: Request): Promise<Response> {
  return reportDailyCollectionRoute(request);
}
