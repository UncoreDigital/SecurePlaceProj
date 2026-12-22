import { cache } from "react";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createServerSupabase } from "@/lib/supabase/server";

export type UserRole =
  | "super_admin"
  | "firm_admin"
  | "location_admin"
  | "website_admin"
  | "employee";

export const WEBSITE_ROLES: readonly UserRole[] = ["super_admin", "website_admin"];
export const ADMIN_ROLES: readonly UserRole[] = [
  "super_admin",
  "firm_admin",
  "location_admin",
];
export const SUPER_ADMIN_ROLES: readonly UserRole[] = ["super_admin"];

export interface UserProfileRecord {
  role: UserRole;
  firm_id: string | null;
  is_all_location_admin: boolean;
  is_active: boolean | null;
  first_name?: string | null;
  last_name?: string | null;
}

export type ServerAuthContext =
  | {
      authenticated: true;
      user: User;
      profile: UserProfileRecord;
      role: UserRole;
      error: null;
    }
  | {
      authenticated: false;
      user: null;
      profile: null;
      role: null;
      error: string;
    };

/**
 * Resolves the authenticated Supabase user and authoritative database role from
 * `public.user_profiles` for the current request. Fails closed if the user is
 * unauthenticated, missing a profile, or marked inactive.
 */
export const getServerAuthContext = cache(async (): Promise<ServerAuthContext> => {
  try {
    const supabase = await createServerSupabase();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return {
        authenticated: false,
        user: null,
        profile: null,
        role: null,
        error: userError?.message || "Not authenticated",
      };
    }

    const { data: profile, error: profileError } = await supabase
      .from("user_profiles")
      .select("role, firm_id, is_all_location_admin, is_active, first_name, last_name")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError || !profile?.role) {
      return {
        authenticated: false,
        user: null,
        profile: null,
        role: null,
        error: profileError?.message || "User profile not found",
      };
    }

    if (profile.is_active === false) {
      return {
        authenticated: false,
        user: null,
        profile: null,
        role: null,
        error: "User account is inactive",
      };
    }

    const normalizedProfile: UserProfileRecord = {
      role: profile.role as UserRole,
      firm_id: (profile.firm_id as string | null) ?? null,
      is_all_location_admin: Boolean(profile.is_all_location_admin),
      is_active: profile.is_active ?? true,
      first_name: profile.first_name ?? null,
      last_name: profile.last_name ?? null,
    };

    return {
      authenticated: true,
      user,
      profile: normalizedProfile,
      role: normalizedProfile.role,
      error: null,
    };
  } catch (error: any) {
    return {
      authenticated: false,
      user: null,
      profile: null,
      role: null,
      error: error?.message || "Authentication error",
    };
  }
});

/**
 * Resolves the active location ID for a single-location `location_admin`.
 */
export async function resolveAdminLocationId(
  userId: string,
  profile: Pick<UserProfileRecord, "role" | "is_all_location_admin">
): Promise<string | null> {
  if (profile.role !== "location_admin" || profile.is_all_location_admin) {
    return null;
  }
  const supabase = await createServerSupabase();
  const { data: loc } = await supabase
    .from("locations")
    .select("id")
    .eq("auth_user_id", userId)
    .maybeSingle();
  return (loc?.id as string | undefined) ?? null;
}

/**
 * Server Component / Layout guard: verifies authenticated Supabase user and DB role.
 * Redirects `website_admin` back to `/website` if they request a non-Website page.
 */
export async function requirePageRoles(
  allowedRoles: readonly UserRole[],
  fallbackPath = "/"
) {
  const ctx = await getServerAuthContext();
  if (!ctx.authenticated) {
    redirect("/");
  }
  if (!allowedRoles.includes(ctx.role)) {
    redirect(ctx.role === "website_admin" ? "/website" : fallbackPath);
  }
  return ctx;
}

export async function requireWebsitePageAccess() {
  return requirePageRoles(WEBSITE_ROLES, "/");
}

export async function requireSuperAdminPageAccess() {
  return requirePageRoles(SUPER_ADMIN_ROLES, "/");
}

export async function requireAdminPageAccess() {
  return requirePageRoles(ADMIN_ROLES, "/");
}

/**
 * Server Action guard for Website CMS actions (returns `{ ok: false, error }` to
 * match `ActionResult`).
 */
export async function requireWebsiteAccess(): Promise<
  | { ok: true; user: User; role: "super_admin" | "website_admin" }
  | { ok: false; error: string }
> {
  const ctx = await getServerAuthContext();
  if (!ctx.authenticated) {
    return { ok: false, error: "Your session has expired. Please log in again." };
  }
  if (!WEBSITE_ROLES.includes(ctx.role)) {
    return {
      ok: false,
      error: "You are not permitted to access website content.",
    };
  }
  return {
    ok: true,
    user: ctx.user,
    role: ctx.role as "super_admin" | "website_admin",
  };
}

/**
 * Server Action guard for privileged non-Website operations. Throws on unauthorized access.
 */
export async function requireRolesOrThrow(
  allowedRoles: readonly UserRole[],
  errorMessage = "Insufficient permissions."
) {
  const ctx = await getServerAuthContext();
  if (!ctx.authenticated) {
    throw new Error("Authentication required. Please log in again.");
  }
  if (!allowedRoles.includes(ctx.role)) {
    throw new Error(errorMessage);
  }
  return ctx;
}

export async function requireSuperAdminAction() {
  return requireRolesOrThrow(
    SUPER_ADMIN_ROLES,
    "Only super admins can perform this operation."
  );
}

export async function requireAdminAction() {
  return requireRolesOrThrow(
    ADMIN_ROLES,
    "Only administrators can perform this operation."
  );
}

/**
 * API route handler guard returning a ready `NextResponse` (401/403) when unauthorized.
 */
export async function authorizeApiRoles(
  allowedRoles: readonly UserRole[],
  forbiddenMessage = "Forbidden"
): Promise<
  | {
      ok: true;
      user: User;
      profile: UserProfileRecord;
      role: UserRole;
    }
  | {
      ok: false;
      response: NextResponse;
    }
> {
  const ctx = await getServerAuthContext();
  if (!ctx.authenticated) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Not authenticated" }, { status: 401 }),
    };
  }
  if (!allowedRoles.includes(ctx.role)) {
    return {
      ok: false,
      response: NextResponse.json({ error: forbiddenMessage }, { status: 403 }),
    };
  }
  return {
    ok: true,
    user: ctx.user,
    profile: ctx.profile,
    role: ctx.role,
  };
}

// Legacy compatibility exports (updated to read authoritative user_profiles and fail closed)
export const getUserWithProfile = cache(async () => {
  const ctx = await getServerAuthContext();
  if (!ctx.authenticated) {
    return { user: null, profile: null, error: ctx.error };
  }
  const fullName =
    [ctx.profile.first_name, ctx.profile.last_name].filter(Boolean).join(" ") || null;
  return {
    user: ctx.user,
    profile: {
      full_name: fullName,
      role: ctx.profile.role,
      firm_id: ctx.profile.firm_id,
    },
    error: null,
  };
});

export const requireAdmin = cache(async () => {
  const ctx = await getServerAuthContext();
  if (!ctx.authenticated) {
    return { authorized: false, error: ctx.error, role: null, firmId: null };
  }
  if (ctx.role !== "super_admin" && ctx.role !== "firm_admin") {
    return {
      authorized: false,
      error: "Insufficient permissions",
      role: null,
      firmId: null,
    };
  }
  return {
    authorized: true,
    error: null,
    role: ctx.role as "super_admin" | "firm_admin",
    firmId: ctx.profile.firm_id,
  };
});

export const requireSuperAdmin = cache(async () => {
  const ctx = await getServerAuthContext();
  if (!ctx.authenticated) {
    return { authorized: false, error: ctx.error, role: null, firmId: null };
  }
  if (ctx.role !== "super_admin") {
    return {
      authorized: false,
      error: "Insufficient permissions",
      role: null,
      firmId: null,
    };
  }
  return {
    authorized: true,
    error: null,
    role: ctx.role as "super_admin",
    firmId: ctx.profile.firm_id,
  };
});
