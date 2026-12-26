import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  resolvePeersUnderSameHeadUserIds,
  appendDirectBossProfile,
  resolveDirectBossProfile,
  resolveReportingChainFromAuth,
  resolveSubordinateUserIds,
} from "../../../lib/salesHierarchy.js";
import {
  authSalesmanCodeCandidates,
  expandMutualGroupScopeIdentities,
  fuzzyMatchedProfileCodes,
  mergeMutualGroupProfiles,
  salesmanScopeSearchIdentities,
} from "../../../lib/mutualSalesmanGroups.js";
import { loadShareRowsForScope } from "../../../lib/customerBookShares.js";
import { loadSharedCustomerCodesForViewer } from "../../../lib/customerShares.js";
import { pricingRegionsFromMetadata } from "../../../lib/regionalPricing.js";
import { profileHasCompanyWideSalesScope } from "../../../lib/salesScopeAccess.js";
import { withSalesScopeResolveCache } from "../../../lib/salesScopeResolveCache.js";

export const runtime = "nodejs";
export const maxDuration = 60;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
}

function normalizeRole(value) {
  return String(value || "").trim().toLowerCase();
}

function isProductPromoterRole(role) {
  const normalized = normalizeRole(role);
  return normalized === "product-promoter" || normalized === "product_promoter";
}

function isSalesTeamRole(role) {
  const normalized = normalizeRole(role);
  return ["salesman", "manager", "admin", "report-user", "report_user", "invoice_maker", "invoice-maker", "product-promoter", "product_promoter"].includes(normalized);
}

function profileCodeCandidates(profile) {
  return salesmanScopeSearchIdentities(profile);
}

function authScopeSearchCodes(authUser, profile) {
  const own = new Set(salesmanScopeSearchIdentities(profile));
  return authSalesmanCodeCandidates(authUser).filter((code) => own.has(normalizeCode(code)) || own.has(code));
}

async function resolveSalesScopeForUserIdUncached(admin, userId) {
  const { data: authData, error: authError } = await admin.auth.admin.getUserById(userId);
  if (authError || !authData?.user) {
    throw new Error("User not found.");
  }

  const user = authData.user;

  const { data: currentProfile, error: profileError } = await admin
    .from("profiles")
    .select("id,role,salesman_code,salesman_name")
    .eq("id", userId)
    .single();

  if (profileError || !currentProfile) {
    throw new Error("Profile not found.");
  }

  const role = normalizeRole(currentProfile.role);
  const currentSalesmanCode = normalizeCode(currentProfile.salesman_code);

  const [profilesRes, usersRes] = await Promise.all([
    admin
      .from("profiles")
      .select("id,role,salesman_code,salesman_name")
      .order("salesman_name"),
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ]);

  if (profilesRes.error) throw profilesRes.error;
  if (usersRes.error) throw usersRes.error;

  const allProfiles = profilesRes.data || [];
  const scopedProfiles = allProfiles.filter((profile) => isSalesTeamRole(profile.role));
  const authUsers = usersRes.data?.users || [];
  const authMap = new Map(authUsers.map((entry) => [entry.id, entry]));
  const currentAuthUser = authMap.get(currentProfile.id) || user;
  const currentMetadata = currentAuthUser?.user_metadata || currentAuthUser?.app_metadata || {};
  const inheritedHeadCode = normalizeCode(currentMetadata.head_salesman_code);

  const companyWideSalesScope = profileHasCompanyWideSalesScope({
    role: currentProfile.role,
    salesmanCode: currentProfile.salesman_code,
    collectionOnlyMetadata: Boolean(currentMetadata.collection_only),
  });
  // A salesman, including a team head, sees only himself and people below him.
  const hasAllAccess = companyWideSalesScope;
  // Old Pending Orders: company-wide roles only — not Soyeb's special sales flag,
  // and not mutual/shared-book peers. Self + reporting chain above/below.
  const pendingOrdersHasAllAccess = companyWideSalesScope;

  const subordinateIds = companyWideSalesScope
    ? new Set()
    : resolveSubordinateUserIds(authUsers, currentProfile, allProfiles);
  const ancestorProfiles = companyWideSalesScope
    ? []
    : resolveReportingChainFromAuth({
      actorUserId: currentProfile.id,
      profiles: allProfiles,
      authUsers,
    });

  let members = [];
  if (["admin", "report-user", "report_user", "manager"].includes(role)) {
    members = scopedProfiles;
  } else if (isProductPromoterRole(role) && inheritedHeadCode) {
    const headProfile = {
      salesman_code: inheritedHeadCode,
      salesman_name: currentMetadata.head_salesman_name || inheritedHeadCode,
    };
    const peerIds = resolvePeersUnderSameHeadUserIds(authUsers, headProfile);

    members = scopedProfiles.filter((profile) => {
      const profileCode = normalizeCode(profile.salesman_code);
      return profileCode === inheritedHeadCode || peerIds.has(profile.id);
    });
  } else {
    members = scopedProfiles.filter((profile) => profile.id === currentProfile.id || subordinateIds.has(profile.id));

    if (!members.some((profile) => profile.id === currentProfile.id)) {
      members = [currentProfile, ...members];
    }
  }

  const shareRows = await loadShareRowsForScope(admin, allProfiles);
  const shareOptions = shareRows == null ? {} : { shareRows };
  const reportingTeamProfiles = ["admin", "report-user", "report_user", "manager"].includes(role)
    ? scopedProfiles
    : members.filter((profile) => profile.id === currentProfile.id || subordinateIds.has(profile.id));
  if (!reportingTeamProfiles.some((profile) => profile.id === currentProfile.id)) {
    reportingTeamProfiles.unshift(currentProfile);
  }

  members = mergeMutualGroupProfiles(members, allProfiles, currentProfile, shareOptions);
  const mutualGroupCodes = expandMutualGroupScopeIdentities(allProfiles, currentProfile, shareOptions);
  const sharedCustomerCodes = await loadSharedCustomerCodesForViewer(admin, currentProfile.id);

  const visibleMembers = members.map((profile) => {
    const authUser = authMap.get(profile.id);
    const memberMetadata = authUser?.user_metadata || authUser?.app_metadata || {};
    return {
      id: profile.id,
      role: profile.role || "",
      salesman_code: profile.salesman_code || "",
      salesman_name: profile.salesman_name || "",
      email: authUser?.email || "",
      pricing_region: pricingRegionsFromMetadata(memberMetadata)[0],
    };
  });

  const pricingRegionBySalesmanCode = {};
  allProfiles.forEach((profile) => {
    const authUser = authMap.get(profile.id);
    const memberMetadata = authUser?.user_metadata || authUser?.app_metadata || {};
    const code = normalizeCode(profile.salesman_code);
    if (code) {
      pricingRegionBySalesmanCode[code] = pricingRegionsFromMetadata(memberMetadata)[0];
    }
  });

  const visibleSalesmanCodes = [...new Set([
    ...members.flatMap((member) => profileCodeCandidates(member)),
    ...authScopeSearchCodes(currentAuthUser, currentProfile),
    ...fuzzyMatchedProfileCodes(scopedProfiles, currentAuthUser),
    ...mutualGroupCodes,
  ])];
  const reportingTeamMembers = reportingTeamProfiles.map((profile) => ({
    id: profile.id,
    role: profile.role || "",
    salesman_code: profile.salesman_code || "",
    salesman_name: profile.salesman_name || "",
  }));
  const reportingTeamSalesmanCodes = [...new Set(
    reportingTeamProfiles.flatMap((member) => profileCodeCandidates(member)),
  )];
  const reportingTeamUserIds = [...new Set(reportingTeamProfiles.map((profile) => profile.id).filter(Boolean))];
  const fieldSalesman = !companyWideSalesScope && !isProductPromoterRole(role);
  const directBoss = fieldSalesman
    ? resolveDirectBossProfile({
      actorUserId: currentProfile.id,
      profiles: allProfiles,
      authUsers,
    })
    : null;
  const customerVisibleProfiles = fieldSalesman
    ? appendDirectBossProfile(reportingTeamProfiles, directBoss)
    : reportingTeamProfiles;
  const customerVisibleMembers = customerVisibleProfiles.map((profile) => ({
    id: profile.id,
    role: profile.role || "",
    salesman_code: profile.salesman_code || "",
    salesman_name: profile.salesman_name || "",
  }));
  const customerVisibleSalesmanCodes = [...new Set(
    customerVisibleProfiles.flatMap((member) => profileCodeCandidates(member)),
  )];
  const visibleUserIds = isProductPromoterRole(role)
    ? [...new Set([currentProfile.id].filter(Boolean))]
    : [...new Set(visibleMembers.map((member) => member.id).filter(Boolean))];

  const reportingChainUserIds = pendingOrdersHasAllAccess
    ? []
    : [...new Set([
      currentProfile.id,
      ...subordinateIds,
      ...ancestorProfiles.map((profile) => profile.id),
    ].filter(Boolean))];
  const reportingChainIdSet = new Set(reportingChainUserIds);
  const reportingChainProfiles = pendingOrdersHasAllAccess
    ? []
    : allProfiles.filter((profile) => reportingChainIdSet.has(profile.id));
  const reportingChainSalesmanCodes = pendingOrdersHasAllAccess
    ? []
    : [...new Set([
      ...reportingChainProfiles.flatMap((member) => profileCodeCandidates(member)),
      ...authScopeSearchCodes(currentAuthUser, currentProfile),
    ].map(normalizeCode).filter(Boolean))];

  return {
    success: true,
    role,
    currentUserId: currentProfile.id,
    currentSalesmanCode,
    hasAllAccess,
    pendingOrdersHasAllAccess,
    reportingChainUserIds,
    reportingChainSalesmanCodes,
    mutualSalesmanCodes: mutualGroupCodes,
    visibleSalesmanCodes,
    sharedCustomerCodes,
    visibleUserIds,
    visibleMembers,
    reportingTeamMembers,
    reportingTeamSalesmanCodes,
    reportingTeamUserIds,
    customerVisibleMembers,
    customerVisibleSalesmanCodes,
    hasSubordinates: reportingTeamMembers.some((member) => member.id !== currentProfile.id),
    pricingRegion: pricingRegionsFromMetadata(currentMetadata)[0],
    pricingRegions: pricingRegionsFromMetadata(currentMetadata),
    pricingRegionBySalesmanCode,
  };
}

export async function resolveSalesScopeForUserId(admin, userId) {
  return withSalesScopeResolveCache(userId, () => resolveSalesScopeForUserIdUncached(admin, userId));
}

export async function GET(request) {
  try {
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ success: false, error: "Server configuration is incomplete." }, { status: 500 });
    }

    const authHeader = request.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const token = authHeader.replace("Bearer ", "");
    const {
      data: { user },
      error: userError,
    } = await admin.auth.getUser(token);

    if (userError || !user) {
      return NextResponse.json({ success: false, error: "Invalid login session" }, { status: 401 });
    }

    const payload = await resolveSalesScopeForUserId(admin, user.id);
    return NextResponse.json(payload);
  } catch (error) {
    return NextResponse.json({ success: false, error: error.message || "Unable to resolve sales scope." }, { status: 500 });
  }
}