import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { CreateFeeForm } from "./create-fee-form";

export default async function CreateFeePage() {
  return (
    <div className="mx-auto max-w-xl space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href="/dashboard/fees"
          className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Create Fee Entry</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Add a new fee demand for a student
          </p>
        </div>
      </div>

      <CreateFeeForm />
    </div>
  );
}
