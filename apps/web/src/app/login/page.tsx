import { isDemoModeAllowed } from "@/lib/demo";
import Link from "next/link";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main className="flex min-h-screen items-center justify-center bg-ivory">
      <div className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
        <div className="mb-8 text-center">
          <h1 className="text-2xl font-bold text-indigo-brand">QR-Ashram</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Institutional Governance Portal
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <form action="/auth/login" method="POST" className="space-y-4">
          <div>
            <label
              htmlFor="email"
              className="block text-sm font-medium text-charcoal"
            >
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
              placeholder="admin@school.edu.in"
            />
          </div>

          <div>
            <label
              htmlFor="password"
              className="block text-sm font-medium text-charcoal"
            >
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
            />
          </div>

          <button
            type="submit"
            className="w-full rounded-lg bg-indigo-brand px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-tech transition-colors"
          >
            Sign In
          </button>
        </form>

        {isDemoModeAllowed() && (
          <>
            <div className="relative my-6">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-gray-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-white px-2 text-gray-400">or</span>
              </div>
            </div>

            <form action="/auth/demo" method="POST">
              <button
                type="submit"
                className="w-full rounded-lg border border-saffron bg-saffron/10 px-4 py-2.5 text-sm font-medium text-saffron hover:bg-saffron/20 transition-colors"
              >
                Try Demo
              </button>
              <p className="mt-2 text-center text-xs text-gray-400">
                Explore with sample data — no account needed
              </p>
            </form>
          </>
        )}

        <p className="mt-4 text-center text-sm text-gray-inst">
          New institution?{" "}
          <Link
            href="/signup"
            className="font-medium text-indigo-brand hover:underline"
          >
            Create your school
          </Link>
        </p>
      </div>
    </main>
  );
}
