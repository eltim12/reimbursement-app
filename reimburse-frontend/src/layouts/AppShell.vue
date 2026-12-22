<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  LayoutDashboard,
  FileText,
  LogOut,
  Menu,
  Receipt,
  BarChart3,
  Tags,
  UserRound,
  Users,
  Building2,
  ShoppingCart,
  ClipboardCheck,
  Store,
  LayoutGrid,
  PanelLeft,
  X,
} from "@lucide/vue";
import LangToggle from "@/components/LangToggle.vue";
import Button from "@/components/ui/Button.vue";
import { useI18n } from "@/composables/useI18n";
import { cn } from "@/lib/utils";
import api from "@/services/api";

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const mobileOpen = ref(false);
const collapsed = ref(false);

function setCollapsed(next) {
  collapsed.value = next;
  localStorage.setItem("whtb-sidebar", next ? "collapsed" : "expanded");
}

function onSidebarKey(event) {
  if (event.key.toLowerCase() !== "b" || event.altKey || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  setCollapsed(!collapsed.value);
}
const userTick = ref(0);

const user = computed(() => {
  userTick.value;
  try {
    return JSON.parse(localStorage.getItem("user") || "{}");
  } catch {
    return {};
  }
});

onMounted(async () => {
  collapsed.value = localStorage.getItem("whtb-sidebar") === "collapsed";
  window.addEventListener("keydown", onSidebarKey);
  try {
    const response = await api.getProfile();
    if (response.success) {
      const stored = JSON.parse(localStorage.getItem("user") || "{}");
      localStorage.setItem(
        "user",
        JSON.stringify({ ...stored, ...response.user }),
      );
      userTick.value += 1;
    }
  } catch {
    /* ignore */
  }
});

onUnmounted(() => {
  window.removeEventListener("keydown", onSidebarKey);
});

const isManagement = computed(() => user.value.role === "management");
const isStakeholder = computed(() => user.value.role === "stakeholder");
const isSuperadmin = computed(() => user.value.role === "superadmin");
const isRequestor = computed(() => user.value.role === "requestor");
const canDecidePurchase = computed(
  () =>
    isSuperadmin.value ||
    user.value.role === "admin" ||
    user.value.role === "management",
);
const hasFinanceModule = computed(() => {
  const mods = user.value.mods;
  if (!Array.isArray(mods)) return true; // legacy local JWT
  return mods.includes("finance") || isSuperadmin.value;
});
const canManageCategories = computed(() =>
  ["management", "finance", "admin"].includes(user.value.role),
);
const canViewCategories = computed(
  () => canManageCategories.value || isStakeholder.value,
);
const canViewUsers = computed(
  () => isManagement.value || isStakeholder.value,
);
const canAccessPurchasing = computed(
  () =>
    hasFinanceModule.value &&
    (isSuperadmin.value || !!user.value.purchasing_enabled),
);

const PORTAL_URL = (
  import.meta.env.VITE_PORTAL_URL || "https://app.whtb.glass"
).replace(/\/$/, "");

const showPortalLink = computed(() => {
  // Always offer a way back to the app picker for SSO users
  const mods = user.value.mods;
  if (Array.isArray(mods)) return true;
  return !!user.value.isPlatformAdmin;
});

const goPortal = () => {
  window.location.href = PORTAL_URL;
};

const navItems = computed(() => {
  if (isSuperadmin.value) {
    const items = [
      {
        to: "/superadmin/companies",
        label: t("navCompanies"),
        icon: Building2,
        exact: true,
      },
      { to: "/", label: t("navHome"), icon: LayoutDashboard, exact: true },
      {
        to: "/analytics",
        label: t("navAnalytics"),
        icon: BarChart3,
        exact: true,
      },
      {
        to: "/purchasing",
        label: t("navPurchasing"),
        icon: ShoppingCart,
        exact: true,
      },
      {
        to: "/purchasing/approvals",
        label: t("navPurchaseApprovals"),
        icon: ClipboardCheck,
        exact: true,
      },
      {
        to: "/suppliers",
        label: t("navSuppliers"),
        icon: Store,
        exact: false,
      },
      {
        to: "/categories",
        label: t("navCategories"),
        icon: Tags,
        exact: true,
      },
      {
        to: "/users",
        label: t("navUsers"),
        icon: Users,
        exact: true,
      },
    ];
    if (route.name === "ListDetail" && route.params.id) {
      items.push({
        to: `/lists/${route.params.id}`,
        label: t("navList"),
        icon: FileText,
        exact: false,
      });
    }
    items.push({
      to: "/profile",
      label: t("navProfile"),
      icon: UserRound,
      exact: true,
    });
    return items;
  }

  if (isRequestor.value) {
    return [
      {
        to: "/purchasing",
        label: t("navPurchasing"),
        icon: ShoppingCart,
        exact: true,
      },
      {
        to: "/profile",
        label: t("navProfile"),
        icon: UserRound,
        exact: true,
      },
    ];
  }

  const items = [
    { to: "/", label: t("navHome"), icon: LayoutDashboard, exact: true },
    {
      to: "/analytics",
      label: t("navAnalytics"),
      icon: BarChart3,
      exact: true,
    },
  ];
  if (canAccessPurchasing.value) {
    items.push({
      to: "/purchasing",
      label: t("navPurchasing"),
      icon: ShoppingCart,
      exact: true,
    });
    if (canDecidePurchase.value) {
      items.push({
        to: "/purchasing/approvals",
        label: t("navPurchaseApprovals"),
        icon: ClipboardCheck,
        exact: true,
      });
    }
    items.push({
      to: "/suppliers",
      label: t("navSuppliers"),
      icon: Store,
      exact: false,
    });
  }
  if (canViewCategories.value) {
    items.push({
      to: "/categories",
      label: t("navCategories"),
      icon: Tags,
      exact: true,
    });
  }
  if (canViewUsers.value) {
    items.push({
      to: "/users",
      label: t("navUsers"),
      icon: Users,
      exact: true,
    });
  }
  if (route.name === "ListDetail" && route.params.id) {
    items.push({
      to: `/lists/${route.params.id}`,
      label: t("navList"),
      icon: FileText,
      exact: false,
    });
  }
  items.push({
    to: "/profile",
    label: t("navProfile"),
    icon: UserRound,
    exact: true,
  });
  return items;
});

const isActive = (item) => {
  if (item.exact) return route.path === item.to;
  return route.path.startsWith(item.to);
};

const handleLogout = async () => {
  const { getRefreshToken } = await import("@/utils/session");
  const refreshToken = getRefreshToken();
  try {
    if (refreshToken) {
      await Promise.race([
        api.logout(refreshToken),
        new Promise((resolve) => setTimeout(resolve, 4000)),
      ]);
    }
  } catch {
    /* ignore revoke errors */
  }
  const { clearSession } = await import("@/services/api");
  clearSession();
  const { redirectToPortalLogin } = await import("@/utils/portal");
  redirectToPortalLogin({ logout: true });
};

const go = (item) => {
  if (!item.to) return;
  router.push(item.to);
  mobileOpen.value = false;
};
</script>

<template>
  <div
    class="flex h-dvh max-h-dvh w-full overflow-hidden bg-neutral-50 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-neutral-900"
  >
    <!-- Desktop sidebar -->
    <aside
      id="app-sidebar"
      :class="
        cn(
          'hidden h-full min-h-0 shrink-0 flex-col overflow-hidden border-r border-neutral-200 bg-white transition-[width] duration-200 ease-linear motion-reduce:transition-none md:flex',
          collapsed ? 'w-16' : 'w-60',
        )
      "
    >
      <div
        :class="cn('flex h-16 items-center gap-2 border-b border-neutral-200', collapsed ? 'justify-center px-2' : 'px-5')"
      >
        <div class="rounded-lg bg-neutral-100 p-2">
          <Receipt class="h-4 w-4 text-neutral-900" />
        </div>
        <span v-show="!collapsed" class="truncate text-sm font-semibold">{{ t("appTitle") }}</span>
      </div>

      <nav class="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
        <button
          v-for="item in navItems"
          :key="item.label"
          type="button"
          :title="collapsed ? item.label : undefined"
          :class="
            cn(
              'flex min-h-11 w-full items-center gap-3 rounded-lg py-2.5 text-left text-sm font-medium transition-[transform,background-color,color] duration-150 ease-out active:scale-[0.98]',
              collapsed ? 'justify-center px-2' : 'px-3',
              isActive(item)
                ? 'bg-neutral-900 text-white'
                : 'text-neutral-600 hover:bg-neutral-100',
            )
          "
          @click="go(item)"
        >
          <component :is="item.icon" class="h-4 w-4 shrink-0" />
          <span v-show="!collapsed" class="truncate">{{ item.label }}</span>
        </button>
      </nav>

      <div class="shrink-0 border-t border-neutral-200 bg-white p-3">
        <div v-show="!collapsed" class="mb-2 space-y-0.5 px-3">
          <div class="truncate text-sm font-medium text-neutral-900">
            {{ user.name || "—" }}
          </div>
          <div class="truncate text-xs text-neutral-500">
            {{ user.email || "" }}
          </div>
        </div>
        <div
          v-show="collapsed"
          class="mx-auto mb-2 flex size-8 items-center justify-center rounded-lg bg-neutral-100 text-xs font-semibold text-neutral-900"
          :title="`${user.name || ''} · ${user.email || ''}`"
        >
          {{ (user.name || user.email || "?").slice(0, 1).toUpperCase() }}
        </div>
        <Button
          v-if="showPortalLink"
          variant="ghost"
          :title="collapsed ? t('navPortal') : undefined"
          :class="cn('mb-1 w-full text-neutral-600', collapsed ? 'justify-center px-2' : 'justify-start')"
          @click="goPortal"
        >
          <LayoutGrid class="h-4 w-4" />
          <span v-show="!collapsed">{{ t("navPortal") }}</span>
        </Button>
        <Button
          variant="ghost"
          :title="collapsed ? t('logout') : undefined"
          :class="cn('w-full text-neutral-600', collapsed ? 'justify-center px-2' : 'justify-start')"
          @click="handleLogout"
        >
          <LogOut class="h-4 w-4" />
          <span v-show="!collapsed">{{ t("logout") }}</span>
        </Button>
      </div>
    </aside>

    <!-- Mobile drawer -->
    <div
      v-if="mobileOpen"
      class="fixed inset-0 z-40 bg-black/40 md:hidden"
      @click="mobileOpen = false"
    />
    <aside
      :class="
        cn(
          'fixed inset-y-0 left-0 z-50 flex min-h-0 w-60 flex-col border-r border-neutral-200 bg-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] transition-transform md:hidden',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )
      "
    >
      <div
        class="flex h-16 items-center justify-between border-b border-neutral-200 px-5"
      >
        <span class="text-sm font-semibold">{{ t("appTitle") }}</span>
        <Button variant="ghost" size="icon-sm" @click="mobileOpen = false">
          <X class="h-4 w-4" />
        </Button>
      </div>
      <nav class="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
        <button
          v-for="item in navItems"
          :key="`m-${item.label}`"
          type="button"
          :class="
            cn(
              'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-[transform,background-color,color] duration-150 ease-out active:scale-[0.98]',
              isActive(item)
                ? 'bg-neutral-900 text-white'
                : 'text-neutral-600 hover:bg-neutral-100',
            )
          "
          @click="go(item)"
        >
          <component :is="item.icon" class="h-4 w-4 shrink-0" />
          {{ item.label }}
        </button>
      </nav>
      <div class="shrink-0 border-t border-neutral-200 bg-white p-3">
        <div class="mb-2 space-y-0.5 px-3">
          <div class="truncate text-sm font-medium text-neutral-900">
            {{ user.name || "—" }}
          </div>
          <div class="truncate text-xs text-neutral-500">
            {{ user.email || "" }}
          </div>
        </div>
        <Button
          v-if="showPortalLink"
          variant="ghost"
          class="mb-1 w-full justify-start text-neutral-600"
          @click="goPortal"
        >
          <LayoutGrid class="h-4 w-4" />
          {{ t("navPortal") }}
        </Button>
        <Button
          variant="ghost"
          class="w-full justify-start text-neutral-600"
          @click="handleLogout"
        >
          <LogOut class="h-4 w-4" />
          {{ t("logout") }}
        </Button>
      </div>
    </aside>

    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <header
        class="flex h-16 shrink-0 items-center justify-between border-b border-neutral-200 bg-white px-4 md:px-6"
      >
        <div class="flex items-center">
          <Button
            variant="ghost"
            size="icon"
            class="md:hidden"
            @click="mobileOpen = true"
          >
            <Menu class="h-5 w-5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class="hidden md:inline-flex"
            :aria-expanded="!collapsed"
            aria-controls="app-sidebar"
            :aria-label="collapsed ? t('sidebarExpand') : t('sidebarCollapse')"
            @click="setCollapsed(!collapsed)"
          >
            <PanelLeft class="h-4 w-4" />
          </Button>
        </div>
        <LangToggle />
      </header>

      <main class="relative min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        <slot />
      </main>
    </div>
  </div>
</template>
