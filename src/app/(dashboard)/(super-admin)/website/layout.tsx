import Link from "next/link";
import { WebsiteAdminGuard } from "@/components/AuthGuard";
import { requireWebsitePageAccess } from "@/lib/auth-utils";
import WebsiteTabs from "./WebsiteTabs.client";

/**
 * Website CMS section.
 *
 * Everything under /website authors content for the public marketing site
 * (secureplacetowork.com), which reads the marketing schema with the anon key.
 * Accessible only to super_admin and website_admin — verified both server-side
 * (Supabase auth + user_profiles.role) and client-side via WebsiteAdminGuard.
 */
export default async function WebsiteLayout({ children }: { children: React.ReactNode }) {
  const { role } = await requireWebsitePageAccess();
  const homeHref = role === "website_admin" ? "/website" : "/super-admin-dashboard";

  return (
    <WebsiteAdminGuard>
      <div className="container mx-auto">
        <nav className="mb-2 flex items-center gap-2 text-sm text-gray-500">
          <Link href={homeHref} className="hover:text-gray-700">
            Home
          </Link>
          <span>&gt;</span>
          <span>Website</span>
        </nav>

        <h1 className="text-3xl font-bold text-brand-blue">Website</h1>
        <p className="mt-1 text-gray-500">
          Content for the public marketing site. Only published items are
          visible to visitors.
        </p>

        <WebsiteTabs />

        <div className="mt-6">{children}</div>
      </div>
    </WebsiteAdminGuard>
  );
}
