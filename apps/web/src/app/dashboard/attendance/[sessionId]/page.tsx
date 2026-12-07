import { notFound } from "next/navigation";
import { getAttendanceSessionDetail } from "@/lib/data/attendance";
import { SessionDetailClient } from "./session-detail-client";

export default async function SessionDetailPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  const session = await getAttendanceSessionDetail(sessionId);

  if (!session) {
    notFound();
  }

  return <SessionDetailClient session={session} />;
}
