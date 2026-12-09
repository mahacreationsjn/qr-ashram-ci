"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { z } from "zod/v4";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { getClientAddress } from "@/lib/request-rate-limit";
import { enforceSignupRateLimits } from "@/lib/signup-rate-limit";

const signupSchema = z.object({
  // School fields
  school_name: z.string().min(2, "School name is required").max(200),
  school_type: z.string().min(1, "School type is required"),
  board_affiliation: z.string().max(100).optional(),
  address: z.string().min(5, "Address is required").max(500),
  city: z.string().min(2, "City is required").max(100),
  state: z.string().min(2, "State is required").max(100),
  pincode: z.string().regex(/^\d{6}$/, "Enter a valid 6-digit pincode"),
  contact_email: z.email("Enter a valid email"),
  contact_phone: z.string().min(10, "Phone number is required").max(15),
  student_count: z.coerce.number().int().min(1, "Student count is required").max(10000),
  plan: z.enum(["starter", "professional", "enterprise"], {
    message: "Select a plan",
  }),
  // Admin fields
  admin_name: z.string().min(2, "Admin name is required").max(200),
  admin_email: z.email("Enter a valid admin email"),
  admin_password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(72)
    .regex(
      /(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/,
      "Password must contain uppercase, lowercase, and a number"
    ),
});

export interface SignupState {
  error?: string;
  fieldErrors?: Record<string, string>;
  success?: boolean;
}

// @validator:public-action — public tenant signup; no authenticated session available at this point
export async function createSchoolAndAdmin(
  _prevState: SignupState,
  formData: FormData
): Promise<SignupState> {
  const raw = Object.fromEntries(formData.entries());

  const parsed = signupSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (typeof key === "string") fieldErrors[key] = issue.message;
    }
    return { fieldErrors };
  }

  const d = parsed.data;

  // Rate-limit check — must happen before any DB writes.
  const requestHeaders = await headers();
  const ip = getClientAddress(requestHeaders as unknown as Headers);
  const rateLimit = await enforceSignupRateLimits({ ip, email: d.admin_email });
  if (!rateLimit.allowed) {
    const minutes = Math.ceil(rateLimit.retryAfterSeconds / 60);
    const window = minutes === 1 ? "1 minute" : `${minutes} minutes`;
    return {
      error:
        rateLimit.reason === "email"
          ? `Too many signup attempts for this email. Please try again in ${window}.`
          : `Too many signup attempts from your location. Please try again in ${window}.`,
    };
  }

  const supabase = await createClient();
  const adminClient = createAdminClient();

  // 1. Create auth user
  const { data: authData, error: authError } =
    await adminClient.auth.admin.createUser({
      email: d.admin_email,
      password: d.admin_password,
      email_confirm: true,
      role: "authenticated",
      app_metadata: { role: "school_admin" },
    });

  if (authError) {
    if (authError.message.includes("already been registered")) {
      return { error: "An account with this email already exists. Please sign in instead." };
    }
    return { error: "Failed to create account. Please try again." };
  }

  const userId = authData.user.id;

  // 2. Create school (tenant)
  const slug = d.school_name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

  const fullAddress = [d.address, d.city, d.state, d.pincode]
    .filter(Boolean)
    .join(", ");
  const schoolSlug = `${slug}-${Date.now().toString(36)}`;

  const { data: school, error: schoolError } = await adminClient
    .from("schools")
    .insert({
      name: d.school_name,
      slug: schoolSlug,
      school_type: d.school_type,
      board_affiliation: d.board_affiliation || null,
      address: fullAddress,
      contact_email: d.contact_email,
      contact_phone: d.contact_phone,
      student_count: d.student_count,
      current_plan: d.plan,
      subscription_status: "trial",
    })
    .select("id")
    .single();

  if (schoolError || !school) {
    // Clean up auth user on school creation failure
    await adminClient.auth.admin.deleteUser(userId);
    return { error: "Failed to set up school. Please try again." };
  }

  const tenantId = school.id;

  // 3. Update auth user with tenant_id
  await adminClient.auth.admin.updateUserById(userId, {
    role: "authenticated",
    app_metadata: { role: "school_admin", tenant_id: tenantId },
  });

  // 4. Create admin profile
  const nameParts = d.admin_name.trim().split(/\s+/);
  const firstName = nameParts[0];
  const lastName = nameParts.slice(1).join(" ") || firstName;

  const qrHash = `QR-${tenantId.slice(0, 8)}-ADM-${Date.now().toString(36)}`;

  const { error: profileError } = await adminClient.from("profiles").insert({
    tenant_id: tenantId,
    user_id: userId,
    full_name: d.admin_name,
    first_name: firstName,
    last_name: lastName,
    role: "school_admin",
    qr_hash: qrHash,
    status: "ACTIVE",
    contact_email: d.admin_email,
    contact_phone: d.contact_phone,
  });

  if (profileError) {
    // Clean up on profile failure
    await adminClient.from("schools").delete().eq("id", tenantId);
    await adminClient.auth.admin.deleteUser(userId);
    return { error: "Failed to create admin profile. Please try again." };
  }

  // 5. Sign in the new user
  await supabase.auth.signInWithPassword({
    email: d.admin_email,
    password: d.admin_password,
  });

  redirect("/dashboard");
}
