import { notFound, redirect } from "next/navigation";
import Image from "next/image";
import sharp from "sharp";
import { z } from "zod/v4";
import { getAuthContext } from "@/lib/rbac";
import { createClient } from "@/lib/supabase/server";
import { readIssuedSchoolImage } from "@/lib/storage";
import { isDemoMode } from "@/lib/demo";
import { ReceiptPrintButton } from "./receipt-print-button";

function escapeXml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export default async function IssuedReceipt({ params }: { params: Promise<{ receiptId: string }> }) {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login");
  if (ctx.role !== "school_admin" || await isDemoMode()) notFound();

  const { receiptId } = await params;
  if (!z.uuid().safeParse(receiptId).success) notFound();
  const supabase = await createClient();
  const { data: receipt, error } = await supabase.from("fee_transactions")
    .select("receipt_number, amount, payment_method, received_at, issued_school_profile, schools(name,subscription_status,deleted_at), fee_ledgers(fee_type, profiles!fee_ledgers_tenant_id_student_id_fkey(full_name))")
    .eq("tenant_id", ctx.tenantId)
    .eq("id", receiptId)
    .eq("transaction_type", "payment")
    .maybeSingle();
  if (error) throw error;
  const number = receipt?.receipt_number?.trim();
  if (!receipt || !number) notFound();

  const liveSchool = Array.isArray(receipt.schools) ? receipt.schools[0] : receipt.schools;
  if (!liveSchool || liveSchool.deleted_at) notFound();
  if (["expired", "suspended", "cancelled"].includes(liveSchool.subscription_status)) {
    redirect("/dashboard/billing");
  }

  const school = receipt.issued_school_profile ?? { name: liveSchool.name };
  const [signature, seal, logo] = await Promise.all([
    readIssuedSchoolImage(ctx, "signature", school.signature_image_path ?? null),
    readIssuedSchoolImage(ctx, "seal", school.seal_image_path ?? null),
    readIssuedSchoolImage(ctx, "logo", school.logo_path ?? null),
  ]);
  const logoPng = logo ? await sharp(logo).resize(160, 160, {
    fit: "contain", background: "transparent", withoutEnlargement: true,
  }).png().toBuffer() : null;

  const marks = [
    { image: signature, label: "Signature", left: 0 },
    { image: seal, label: "Seal", left: 440 },
  ].filter(({ image }) => image !== null);
  const markLayers = await Promise.all(marks.map(async ({ image, left }) => ({
    input: await sharp(image!).resize(400, 150, {
      fit: "contain", background: "transparent", withoutEnlargement: true,
    })
      .png().toBuffer(),
    top: 0,
    left,
  })));
  const combined = marks.length ? await sharp({
    create: { width: 840, height: 230, channels: 3, background: "white" },
  }).composite([
    ...markLayers,
    { top: 153, left: 0, input: Buffer.from(`<svg width="840" height="77" xmlns="http://www.w3.org/2000/svg">
      ${marks.map(({ label, left }) => `<text x="${left + 16}" y="26" font-size="22" font-family="sans-serif">${label}</text>`).join("")}
      <text x="16" y="63" font-size="23" font-family="sans-serif">Receipt ${escapeXml(number)}</text>
    </svg>`) },
  ]).png().toBuffer() : null;

  const ledger = Array.isArray(receipt.fee_ledgers) ? receipt.fee_ledgers[0] : receipt.fee_ledgers;
  const student = Array.isArray(ledger?.profiles) ? ledger.profiles[0] : ledger?.profiles;
  return (
    <main className="mx-auto max-w-2xl space-y-4 p-6">
      <ReceiptPrintButton />
      <article className="space-y-5 rounded-lg border border-gray-200 bg-white p-6 print:border-0">
        <header className="space-y-1">
          {logoPng && (
            <Image unoptimized src={`data:image/png;base64,${logoPng.toString("base64")}`}
              width={80} height={80} alt="School logo" />
          )}
          <h1 className="text-2xl font-bold">{school.name}</h1>
          {school.telugu_name && <p lang="te">{school.telugu_name}</p>}
          {school.address && <p>{school.address}</p>}
        </header>
        <h2 className="text-xl font-semibold">Fee receipt {number}</h2>
        <dl className="space-y-2">
          <div><dt className="text-sm text-gray-inst">Student</dt><dd>{student?.full_name ?? "—"}</dd></div>
          <div><dt className="text-sm text-gray-inst">Fee</dt><dd>{ledger?.fee_type ?? "—"}</dd></div>
          <div><dt className="text-sm text-gray-inst">Amount paid</dt><dd>{new Intl.NumberFormat("en-IN", {
            style: "currency", currency: "INR",
          }).format(Number(receipt.amount))}</dd></div>
          <div><dt className="text-sm text-gray-inst">Payment method</dt><dd>{receipt.payment_method}</dd></div>
          <div><dt className="text-sm text-gray-inst">Issued</dt><dd>
            {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })
              .format(new Date(receipt.received_at))}
          </dd></div>
        </dl>
        {school.principal_name && <p>Principal {school.principal_name}</p>}
        {combined && (
          <Image unoptimized src={`data:image/png;base64,${combined.toString("base64")}`}
            width={840} height={230} alt={`${marks.map(({ label }) => label).join(" and ")} for receipt ${number}`} />
        )}
      </article>
    </main>
  );
}
