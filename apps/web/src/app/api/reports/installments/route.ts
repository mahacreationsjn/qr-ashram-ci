import { reportInstallmentsRoute } from '../handlers';

export async function GET(request: Request): Promise<Response> {
  return reportInstallmentsRoute(request);
}
