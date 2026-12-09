import { beforeEach, describe, expect, it, vi } from "vitest";
const { rpc, select, client, demo } = vi.hoisted(() => {
  const rpc = vi.fn();
  const select = vi.fn();
  const demo = vi.fn().mockResolvedValue(false);
  const profile = { id: "student", student_extensions: { admission_number: "A1" }, student_health_records: null };
  const client = { rpc, from: (table: string) => {
    const result = { data: [], error: null };
    const chain: Record<string, unknown> = {};
    for (const method of ["eq", "is", "in", "limit"]) chain[method] = () => chain;
    chain.select = (columns: string) => { select(columns); return chain; };
    chain.single = async () => ({ data: profile, error: null });
    chain.maybeSingle = async () => ({ data: null, error: null });
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
    return chain;
  } };
  return { rpc, select, client, demo };
});
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("@/lib/demo", () => ({ isDemoMode: demo }));
vi.mock("@/lib/data/demo-seed", () => ({ DEMO_STUDENTS: [], getDemoStudentById: () => ({ id: "demo", aadhaar_last4: "4321" }) }));
import { getStudentById } from "@/lib/data/students";
describe("student detail sensitive fields", () => {
  beforeEach(() => { vi.clearAllMocks(); demo.mockResolvedValue(false); });
  it("loads sensitive fields through the guarded RPC", async () => {
    rpc.mockResolvedValue({ data: [{ aadhaar_last4: "1234", aadhaar_verified_at: "2026-01-01T00:00:00Z", religion: "Test", social_category: "GENERAL" }], error: null });
    const result = (await getStudentById("student"))!;
    expect(result.aadhaar_last4).toBe("1234");
    expect(result.aadhaar_verified_at).toBe("2026-01-01T00:00:00Z");
    expect(rpc).toHaveBeenCalledWith("get_student_sensitive_fields", { p_student_id: "student" });
    expect(select.mock.calls[0][0]).not.toMatch(/aadhaar_(?:last4|verified_at|verified_by|number)|religion|social_category/);
  });
  it.each(["denied", "network"])("returns null sensitive fields on %s errors", async (kind) => {
    if (kind === "network") rpc.mockRejectedValue(new Error("network"));
    else rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    const result = (await getStudentById("student"))!;
    expect([result.aadhaar_last4, result.aadhaar_verified_at, result.religion, result.social_category]).toEqual([null, null, null, null]);
    expect(result.admission_number).toBe("A1");
  });
  it("preserves demo behavior", async () => {
    demo.mockResolvedValue(true);
    expect((await getStudentById("demo"))?.aadhaar_last4).toBe("4321");
    expect(rpc).not.toHaveBeenCalled();
  });
});
