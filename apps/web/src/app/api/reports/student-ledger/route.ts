import { reportStudentLedgerRoute } from '../handlers';

export async function GET(request: Request): Promise<Response> {
  return reportStudentLedgerRoute(request);
}
