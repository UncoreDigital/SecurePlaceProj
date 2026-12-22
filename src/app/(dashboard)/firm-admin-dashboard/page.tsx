import { Suspense } from "react";
import { createServerSupabase } from "@/lib/supabase/server";
import { createClient } from "@supabase/supabase-js";
import { Skeleton } from "@/components/ui/skeleton";
import { requireAdminPageAccess } from "@/lib/auth-utils";
import FirmAdminDashboardClient from "./FirmAdminDashboard.client";

interface ChartDataPoint {
  name: string;
  value: number;
  [key: string]: any;
}

interface ChartState {
  drills: {
    data: ChartDataPoint[];
    totalValue: number;
    doneValue: number;
  };
  workshops: {
    data: ChartDataPoint[];
    totalValue: number;
    doneValue: number;
  };
  compliance: {
    data: ChartDataPoint[];
    totalValue: number;
    doneValue: number;
  };
}

interface DashboardStats {
  employees: number;
  volunteers: number;
  emergencies: number;
}

interface DashboardData {
  stats: DashboardStats;
  chartData: ChartState;
  safetyClasses: any[];
  userFullName: string;
  locationId?: string | null;
  locationName?: string;
}

async function getDashboardData(userFirmId: string, locationId: string | null = null): Promise<DashboardData> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  try {
    // --- Fetch Stat Card Data ---
    // Build the queries, apply the optional filter, then await.
    //
    // These were awaited first and .eq() called on the resolved response, which
    // has no such method — so filtering the dashboard by location threw
    // "employeeRes.eq is not a function". The `as any` hid it from the compiler
    // but not from the browser.
    let employeeQuery = supabase
      .from("profiles")
      .select("*", { count: "exact", head: true })
      .eq("role", "employee")
      .eq("firm_id", userFirmId);

    let volunteerQuery = supabase
      .from("profiles")
      .select("*", { count: "exact", head: true })
      .eq("role", "employee")
      .eq("firm_id", userFirmId)
      .eq("is_volunteer", true);

    if (locationId) {
      employeeQuery = employeeQuery.eq("location_id", locationId);
      volunteerQuery = volunteerQuery.eq("location_id", locationId);
    }

    const employeeRes = await employeeQuery;
    const volunteerRes = await volunteerQuery;

    const emergencyRes = { count: 0 };
    // await supabase
    //   .from("incidents")
    //   .select("*", { count: "exact", head: true }).eq("firm_id", userFirmId);

    // --- Fetch Chart Data ---
    // const completedDrillsRes: any = { count: 0 };
    // await supabase
    // .from("drills")
    // .select("*", { count: "exact", head: true })
    // .eq("status", "completed").eq("firm_id", userFirmId);

    const pendingDrillsRes: any = { count: 0 };
    // await supabase
    //   .from("drills")
    //   .select("*", { count: "exact", head: true })
    //   .eq("status", "pending").eq("firm_id", userFirmId);

    // Fetch all safety training documents
    const workshopsRes: any = { count: 0 };
    //  await supabase
    //   .from("trainings")
    //   .select("*").eq("firm_id", userFirmId);

    // --- Fetch Safety Classes Data ---
    let classesQuery = supabase
      .from("scheduled_classes")
      .select(`
        *, 
        safety_class: safety_class_id(title, id, type, duration_minutes, mode), 
        firms:firm_id ( name ), 
        locations:location_id ( id, name )
      `)
      .eq("firm_id", userFirmId)
      .order("start_time", { ascending: false });

    if (locationId) {
      classesQuery = classesQuery.eq("location_id", locationId);
    }

    const { data: classesData, error: classesError } = await classesQuery;

    const completedDrillsRes = classesData?.filter((x: any) => x.status === "completed" && x?.safety_class?.type?.toLocaleLowerCase() == "drill") || [];
    const workshopTypes = classesData?.filter((x: any) => x.status === "completed" && x?.safety_class?.type?.toLocaleLowerCase() == "safety class") || [];
    if (classesError) {
      console.error("Error fetching safety classes:", classesError);
    }

    // Process workshop data to group by type
    // const workshopTypes: { [key: string]: number } = {};
    // (workshopsRes?.data ?? []).forEach((doc: any) => {
    //   workshopTypes[doc.type] = (workshopTypes[doc.type] || 0) + 1;
    // });
    // const processedWorkshops = Object.entries(workshopTypes).map(
    //   ([name, value]) => ({ name, value })
    // );

    // compute drill totals with special overage handling
    const drillTotal = 2; // fixed for now
    const drillDone = completedDrillsRes?.length ?? 0;
    let drillsChartData: ChartDataPoint[];
    if (drillDone >= drillTotal) {
      drillsChartData = [{ name: "Done", value: drillDone }];
    } else {
      const drillPending = drillTotal - drillDone;
      drillsChartData = [
        { name: "Done", value: drillDone },
        { name: "Pending", value: drillPending },
      ];
    }

    // compute workshop totals similarly
    const workshopTotal = 4; // fixed placeholder
    const workshopDone = workshopTypes?.length ?? 0;
    let workshopsChartData: ChartDataPoint[];
    if (workshopDone >= workshopTotal) {
      workshopsChartData = [{ name: "Done", value: workshopDone }];
    } else {
      const workshopPending = workshopTotal - workshopDone;
      workshopsChartData = [
        { name: "Done", value: workshopDone },
        { name: "Pending", value: workshopPending },
      ];
    }

    // compliance rolls up drills + workshops (capped at their respective totals for display)
    const complianceTotal = 6; // hard‑coded until API provides real value
    const complianceDone = Math.min(drillDone, drillTotal) + Math.min(workshopDone, workshopTotal);
    let complianceChartData: ChartDataPoint[];
    if (complianceDone >= complianceTotal) {
      complianceChartData = [{ name: "Done", value: complianceDone }];
    } else {
      const compliancePending = complianceTotal - complianceDone;
      complianceChartData = [
        { name: "Done", value: complianceDone },
        { name: "Pending", value: compliancePending },
      ];
    }

    return {
      stats: {
        employees: employeeRes.count ?? 0,
        volunteers: volunteerRes.count ?? 0,
        emergencies: emergencyRes.count ?? 0,
      },
      chartData: {
        drills: {
          data: drillsChartData,
          totalValue: drillTotal,
          doneValue: drillDone,
        },
        workshops: {
          data: workshopsChartData,
          totalValue: workshopTotal,
          doneValue: workshopDone,
        },
        compliance: {
          data: complianceChartData,
          totalValue: complianceTotal,
          doneValue: complianceDone,
        },
      },
      safetyClasses: classesData || [],
      userFullName: "", // Will be set from user profile
    };
  } catch (error) {
    console.error("Failed to fetch dashboard data:", error);
    return {
      stats: { employees: 0, volunteers: 0, emergencies: 0 },
      chartData: {
        drills: { data: [], totalValue: 0, doneValue: 0 },
        workshops: { data: [], totalValue: 0, doneValue: 0 },
        compliance: { data: [], totalValue: 0, doneValue: 0 },
      },
      safetyClasses: [],
      userFullName: "",
    };
  }
}

function LoadingSpinner() {
  return (
    <>
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
      </div>
      <div className="mt-6 grid gap-6 md:grid-cols-1 lg:grid-cols-3">
        <Skeleton className="h-80" />
        <Skeleton className="h-80" />
        <Skeleton className="h-80" />
      </div>
    </>
  );
}

async function FirmAdminDashboardContent() {
  await requireAdminPageAccess();
  // Get current user context server-side (same pattern as employees page)
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  
  let userRole = "employee";
  let userFirmId = null;
  let userFullName = "";
  let dashboardData: DashboardData | null = null;

  if (user) {
    const { data: profile } = await supabase
      .from("user_profiles")
      .select("role, firm_id, first_name, last_name")
      .eq("id", user.id)
      .single();
    
    if (profile) {
      userRole = profile.role;
      userFirmId = profile.firm_id;
      userFullName = `${profile.first_name || ''} ${profile.last_name || ''}`.trim() || user.email || 'User';

      let locationId: string | null = null;
      let locationName = "";

      if (userRole === "location_admin") {
        const { data: location, error: locationError } = await supabase
          .from("locations")
          .select("id, name")
          .eq("auth_user_id", user.id)
          .maybeSingle();

        if (locationError) {
          console.error("Failed to resolve location for location admin:", locationError.message);
        } else if (location) {
          locationId = location.id;
          locationName = location.name;
        }
      }
      
      // Fetch dashboard data if user has a firm
      if (userFirmId) {
        dashboardData = await getDashboardData(userFirmId, locationId);
        dashboardData.userFullName = userFullName;
        dashboardData.locationId = locationId;
        dashboardData.locationName = locationName;
      }
    }
  }

  // Handle different states
  if (!user) {
    return (
      <div className="container mx-auto py-10">
        <h1 className="text-3xl font-bold text-brand-blue mb-6">Dashboard</h1>
        <div className="text-center py-12">
          <p className="text-lg text-gray-600">User not found</p>
          <p className="text-sm text-gray-500">Please log in to view your dashboard.</p>
        </div>
      </div>
    );
  }

  if (!userFirmId) {
    return (
      <div className="container mx-auto py-10">
        <h1 className="text-3xl font-bold text-brand-blue mb-6">Dashboard</h1>
        <div className="text-center py-12">
          <p className="text-lg text-gray-600">No firm associated</p>
          <p className="text-sm text-gray-500">Your account is not associated with any firm.</p>
          {/* <p className="text-xs text-gray-400 mt-2">
            Debug: userId={user.id}, role={userRole}
          </p> */}
        </div>
      </div>
    );
  }

  if (!dashboardData) {
    return (
      <div className="container mx-auto py-10">
        <h1 className="text-3xl font-bold text-brand-blue mb-6">Dashboard</h1>
        <div className="text-center py-12">
          <p className="text-lg text-gray-600">Failed to load dashboard data</p>
          <p className="text-sm text-gray-500">Please try refreshing the page.</p>
          {/* <p className="text-xs text-gray-400 mt-2">
            Debug: firmId={userFirmId}, userId={user.id}
          </p> */}
        </div>
      </div>
    );
  }

  return (
    <FirmAdminDashboardClient 
      initialDashboardData={dashboardData}
    />
  );
}

export default async function FirmAdminDashboardPage() {
  return (
    <Suspense fallback={<LoadingSpinner />}>
      <FirmAdminDashboardContent />
    </Suspense>
  );
}