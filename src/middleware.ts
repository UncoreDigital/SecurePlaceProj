import { NextRequest, NextResponse } from "next/server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";

function isPublicFormPath(pathname: string, method: string): boolean {
  if (pathname === "/form" || pathname.startsWith("/form/")) {
    return true;
  }

  if (pathname === "/survey" || pathname.startsWith("/survey/")) {
    return true;
  }

  // Public form fetch: GET /api/forms/<formId>
  if (method === "GET" && /^\/api\/forms\/[^/]+$/.test(pathname)) {
    return true;
  }

  // Public form submission: POST /api/forms/<formId>/submit
  if (method === "POST" && /^\/api\/forms\/[^/]+\/submit$/.test(pathname)) {
    return true;
  }

  // Public survey submission: POST /api/surveys/<surveyId>/submit
  if (method === "POST" && /^\/api\/surveys\/[^/]+\/submit$/.test(pathname)) {
    return true;
  }

  return false;
}

function isWebsitePath(pathname: string): boolean {
  return pathname === "/website" || pathname.startsWith("/website/");
}

function copyCookies(from: NextResponse, to: NextResponse) {
  from.cookies.getAll().forEach((cookie) => {
    to.cookies.set(cookie);
  });
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Always allow signout so logout never stalls or loops
  if (pathname === "/api/auth/signout") {
    return NextResponse.next({ request: req });
  }

  // Preserve public employee form routes and public form APIs
  if (isPublicFormPath(pathname, req.method)) {
    return NextResponse.next({ request: req });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    return NextResponse.next({ request: req });
  }

  let response = NextResponse.next({ request: req });

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (
        cookiesToSet: { name: string; value: string; options: CookieOptions }[]
      ) => {
        cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value));
        response = NextResponse.next({ request: req });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    // Allow login page and let API/page guards enforce auth where required
    return response;
  }

  const { data: profile } = await supabase
    .from("user_profiles")
    .select("role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  // Fail closed for inactive accounts or missing profiles on non-login routes
  if (!profile || !profile.role || profile.is_active === false) {
    if (pathname === "/") {
      return response;
    }
    if (pathname.startsWith("/api/") || req.headers.has("next-action")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const loginRedirect = NextResponse.redirect(new URL("/", req.url));
    copyCookies(response, loginRedirect);
    return loginRedirect;
  }

  // Enforce strict Website-only isolation for website_admin
  if (profile.role === "website_admin") {
    if (isWebsitePath(pathname)) {
      return response;
    }

    // Leave "/" accessible so logout flows never bounce in a loop before cookies clear
    if (pathname === "/") {
      return response;
    }

    if (pathname.startsWith("/api/") || req.headers.has("next-action")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const websiteRedirect = NextResponse.redirect(new URL("/website", req.url));
    copyCookies(response, websiteRedirect);
    return websiteRedirect;
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|css|js|map)$).*)",
  ],
};
