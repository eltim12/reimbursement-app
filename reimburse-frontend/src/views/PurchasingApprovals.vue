<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ClipboardCheck,
  FileDown,
  Flag,
  ListFilter,
  MoreHorizontal,
  Pencil,
  Search,
  Trash2,
} from "@lucide/vue";
import AppShell from "@/layouts/AppShell.vue";
import Badge from "@/components/ui/Badge.vue";
import Button from "@/components/ui/Button.vue";
import ConfirmDialog from "@/components/ui/ConfirmDialog.vue";
import DataSkeleton from "@/components/ui/DataSkeleton.vue";
import Dialog from "@/components/ui/Dialog.vue";
import DropdownMenu from "@/components/ui/DropdownMenu.vue";
import DropdownMenuContent from "@/components/ui/DropdownMenuContent.vue";
import DropdownMenuItem from "@/components/ui/DropdownMenuItem.vue";
import DropdownMenuSeparator from "@/components/ui/DropdownMenuSeparator.vue";
import DropdownMenuTrigger from "@/components/ui/DropdownMenuTrigger.vue";
import Input from "@/components/ui/Input.vue";
import Label from "@/components/ui/Label.vue";
import Select from "@/components/ui/Select.vue";
import SelectContent from "@/components/ui/SelectContent.vue";
import SelectGroup from "@/components/ui/SelectGroup.vue";
import SelectItem from "@/components/ui/SelectItem.vue";
import SelectTrigger from "@/components/ui/SelectTrigger.vue";
import SelectValue from "@/components/ui/SelectValue.vue";
import Tabs from "@/components/ui/Tabs.vue";
import TabsList from "@/components/ui/TabsList.vue";
import TabsTrigger from "@/components/ui/TabsTrigger.vue";
import Pagination from "@/components/ui/pagination/Pagination.vue";
import PaginationContent from "@/components/ui/pagination/PaginationContent.vue";
import PaginationEllipsis from "@/components/ui/pagination/PaginationEllipsis.vue";
import PaginationItem from "@/components/ui/pagination/PaginationItem.vue";
import PaginationLink from "@/components/ui/pagination/PaginationLink.vue";
import PaginationNext from "@/components/ui/pagination/PaginationNext.vue";
import PaginationPrevious from "@/components/ui/pagination/PaginationPrevious.vue";
import { useI18n } from "@/composables/useI18n";
import { useToast } from "@/composables/useToast";
import api from "@/services/api";
import { formatLocaleDateShort } from "@/utils/formatters";
import { paginationItems } from "@/utils/pagination";
import { exportPurchaseOrderPdf } from "@/utils/purchaseOrderPdf";
import {
  localizedPurchaseText,
  purchaseItemSummary,
  purchaseListQuery,
} from "@/utils/purchaseListDisplay";

const PAGE_SIZE = 20;
const LIST_QUERY_KEY = "whtb.purchaseApprovalsQuery";

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const { showToast } = useToast();

const currentUser = computed(() => {
  try {
    return JSON.parse(localStorage.getItem("user") || "{}");
  } catch {
    return {};
  }
});
const canDecide = computed(
  () =>
    currentUser.value.role === "superadmin" ||
    currentUser.value.role === "admin" ||
    currentUser.value.role === "management",
);
const canFullEdit = computed(() => {
  const role = currentUser.value.role;
  return role === "superadmin" || role === "admin" || role === "finance" || role === "management" || !!currentUser.value.purchasing_editor;
});

const loading = ref(true);
const failed = ref(false);
const orders = ref([]);
const reviewCount = ref(0);
const total = ref(0);
const pageCount = ref(1);
const searchDraft = ref("");
const showFilterModal = ref(false);
const draftUrgency = ref("");
const draftStatus = ref("");
const draftCategory = ref("");
const draftSort = ref("urgency");
const exportingPoId = ref(null);
const warehouseUnits = ref([]);
const pendingDelete = ref(null);
const deleting = ref(false);
let searchTimer = null;

const view = computed(() => {
  if (route.query.view === "all") return "all";
  if (route.query.view === "review") return "review";
  return canDecide.value ? "review" : "all";
});
const search = computed(() => String(route.query.q || ""));
const urgency = computed(() => String(route.query.urgency || ""));
const status = computed(() => String(route.query.status || ""));
const category = computed(() => String(route.query.category || ""));
const sort = computed(() => {
  const value = String(route.query.sort || "");
  if (["urgency", "newest", "oldest"].includes(value)) return value;
  return view.value === "review" ? "urgency" : "newest";
});
const page = computed(() => Math.max(1, Number(route.query.page) || 1));

const filtersActive = computed(
  () => !!(search.value || urgency.value || status.value || category.value),
);
const activeFilterCount = computed(() => {
  let count = 0;
  if (urgency.value) count += 1;
  if (view.value === "all" && status.value) count += 1;
  if (category.value) count += 1;
  return count;
});

const urgencyItems = computed(() => [
  { value: "", label: t("filterAll") },
  { value: "high", label: t("urgencyHigh") },
  { value: "medium", label: t("urgencyMedium") },
  { value: "low", label: t("urgencyLow") },
]);
const statusItems = computed(() => [
  { value: "", label: t("filterAll") },
  { value: "pending", label: t("statusPending") },
  { value: "approved", label: t("statusApproved") },
  { value: "ordered", label: t("statusOrdered") },
  { value: "partial", label: t("statusPartial") },
  { value: "received", label: t("statusReceived") },
  { value: "rejected", label: t("statusRejected") },
]);
const categoryItems = computed(() => [
  { value: "", label: t("filterAll") },
  { value: "office", label: t("purchasingCatOffice") },
  { value: "production", label: t("purchasingCatProduction") },
]);
const sortItems = computed(() => {
  const items = [
    { value: "newest", label: t("sortNewest") },
    { value: "oldest", label: t("sortOldest") },
  ];
  if (view.value === "review") items.unshift({ value: "urgency", label: t("sortUrgency") });
  return items;
});
const pageItems = computed(() => paginationItems(page.value, pageCount.value));

const labelStatus = (value) => {
  const key = {
    pending: "statusPending",
    approved: "statusApproved",
    ordered: "statusOrdered",
    received: "statusReceived",
    rejected: "statusRejected",
    partial: "statusPartial",
  }[value];
  return key ? t(key) : value || "—";
};
const statusDotClass = (value) => {
  switch (value) {
    case "pending":
      return "bg-sky-600";
    case "approved":
      return "bg-green-600";
    case "ordered":
      return "bg-purple-600";
    case "received":
      return "bg-blue-600";
    case "rejected":
      return "bg-red-600";
    case "partial":
      return "bg-amber-600";
    default:
      return "bg-neutral-400";
  }
};
const labelUrgency = (value) =>
  ({ high: t("urgencyHigh"), medium: t("urgencyMedium"), low: t("urgencyLow") }[value] || value);
const purposeLabel = (row) => localizedPurchaseText(row?.note, locale.value) || "—";
const itemSummary = (row) => purchaseItemSummary(row?.items, locale.value);
const moreItemsLabel = (n) => t("moreItems").replace("{n}", String(n));
const canEditRow = (row) => canFullEdit.value && row?.status !== "received";

function currentState(overrides = {}) {
  return {
    view: view.value,
    search: search.value,
    urgency: urgency.value,
    status: status.value,
    category: category.value,
    sort: sort.value,
    page: page.value,
    ...overrides,
  };
}

function detailTo(row, hash) {
  return {
    name: "PurchasingDetail",
    params: { id: row.id },
    query: { from: "approvals" },
    hash,
  };
}

function rememberList() {
  sessionStorage.setItem(LIST_QUERY_KEY, JSON.stringify(purchaseListQuery(currentState())));
}

function writeQuery(overrides = {}) {
  const next = currentState(overrides);
  if (next.view === "review") next.status = "";
  const query = purchaseListQuery(next);
  sessionStorage.setItem(LIST_QUERY_KEY, JSON.stringify(query));
  router.replace({ name: "PurchasingApprovals", query });
}

async function load() {
  const keepRows = orders.value.length > 0;
  try {
    if (!keepRows) loading.value = true;
    failed.value = false;
    const params = {
      view: view.value,
      page: page.value,
      pageSize: PAGE_SIZE,
      sort: sort.value,
    };
    if (search.value.trim()) params.search = search.value.trim();
    if (urgency.value) params.urgency = urgency.value;
    if (view.value === "all" && status.value) params.status = status.value;
    if (category.value) params.category = category.value;
    const response = await api.getPurchasing(params);
    if (!response.success) throw new Error("load");
    orders.value = response.orders || [];
    reviewCount.value = Number(response.reviewCount) || 0;
    total.value = Number(response.total) || 0;
    pageCount.value = Number(response.pageCount) || 1;
    if (page.value > pageCount.value) writeQuery({ page: pageCount.value });
  } catch (error) {
    if (!keepRows) failed.value = true;
    showToast(error.response?.data?.error || t("failedToLoadPurchasing"), "error");
  } finally {
    loading.value = false;
  }
}

function setView(next) {
  writeQuery({
    view: next,
    page: 1,
    status: next === "review" ? "" : status.value,
    sort: next === "review" ? "urgency" : "newest",
  });
}

function openReview(row) {
  if (!row?.id) return;
  rememberList();
  router.push(detailTo(row));
}

function openFilterSheet() {
  draftUrgency.value = urgency.value;
  draftStatus.value = status.value;
  draftCategory.value = category.value;
  draftSort.value = sort.value;
  showFilterModal.value = true;
}

function applyMobileFilters() {
  writeQuery({
    urgency: draftUrgency.value,
    status: view.value === "all" ? draftStatus.value : "",
    category: draftCategory.value,
    sort: draftSort.value || sort.value,
    page: 1,
  });
  showFilterModal.value = false;
}

async function exportPo(row) {
  if (!row || exportingPoId.value) return;
  exportingPoId.value = row.id;
  try {
    await exportPurchaseOrderPdf(row, warehouseUnits.value);
    showToast(t("pdfExported"));
  } catch {
    showToast(t("pdfExportFailed"), "error");
  } finally {
    exportingPoId.value = null;
  }
}

function askDelete(row) {
  pendingDelete.value = row;
}

async function confirmDelete() {
  if (!pendingDelete.value || deleting.value) return;
  try {
    deleting.value = true;
    const response = await api.deletePurchasing(pendingDelete.value.id);
    if (!response.success) throw new Error("delete");
    pendingDelete.value = null;
    await load();
  } catch (error) {
    showToast(error.response?.data?.error || t("failedToDeletePurchasing"), "error");
  } finally {
    deleting.value = false;
  }
}

function resetFilters() {
  searchDraft.value = "";
  showFilterModal.value = false;
  writeQuery({ search: "", urgency: "", status: "", category: "", page: 1 });
}

watch(searchDraft, (value) => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (value.trim() === search.value) return;
    writeQuery({ search: value.trim(), page: 1 });
  }, 250);
});

watch(
  () => route.query,
  () => {
    searchDraft.value = search.value;
    load();
  },
);

onMounted(async () => {
  searchDraft.value = search.value;
  sessionStorage.setItem(LIST_QUERY_KEY, JSON.stringify(purchaseListQuery(currentState())));
  try {
    const response = await api.getPurchasingUnits();
    warehouseUnits.value = response.success && Array.isArray(response.units) ? response.units : [];
  } catch {
    warehouseUnits.value = [];
  }
  await load();
});
</script>

<template>
  <AppShell>
    <div class="flex flex-col gap-5">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight text-neutral-900">
          {{ t("approvalsTitle") }}
        </h1>
        <p class="mt-1 text-sm text-neutral-500">{{ t("approvalsSubtitle") }}</p>
      </div>

      <Tabs :model-value="view" @update:model-value="setView">
        <TabsList>
          <TabsTrigger v-if="canDecide" value="review">
            {{ t("reviewQueueTab") }} ({{ reviewCount }})
          </TabsTrigger>
          <TabsTrigger value="all">{{ t("allRequestsTab") }}</TabsTrigger>
        </TabsList>
      </Tabs>

      <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div class="relative min-w-0 flex-1">
          <Search
            class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-neutral-400"
            aria-hidden="true"
          />
          <Input
            v-model="searchDraft"
            class="h-11 pl-9"
            :placeholder="t('approvalsSearch')"
            :aria-label="t('approvalsSearch')"
          />
        </div>
        <div class="hidden flex-wrap items-center gap-2 md:flex">
          <Select :model-value="urgency" :items="urgencyItems" @update:model-value="(v) => writeQuery({ urgency: v || '', page: 1 })">
            <SelectTrigger class="h-11 w-40" :aria-label="t('urgency')"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="item in urgencyItems" :key="item.value || 'all-urgency'" :value="item.value">
                  {{ item.label }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <Select
            v-if="view === 'all'"
            :model-value="status"
            :items="statusItems"
            @update:model-value="(v) => writeQuery({ status: v || '', page: 1 })"
          >
            <SelectTrigger class="h-11 w-40" :aria-label="t('purchasingStatus')"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="item in statusItems" :key="item.value || 'all-status'" :value="item.value">
                  {{ item.label }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <Select :model-value="category" :items="categoryItems" @update:model-value="(v) => writeQuery({ category: v || '', page: 1 })">
            <SelectTrigger class="h-11 w-40" :aria-label="t('filterCategory')"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="item in categoryItems" :key="item.value || 'all-category'" :value="item.value">
                  {{ item.label }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <Select :model-value="sort" :items="sortItems" @update:model-value="(v) => writeQuery({ sort: v || sort, page: 1 })">
            <SelectTrigger class="h-11 w-44" :aria-label="t('sortNewest')"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="item in sortItems" :key="item.value" :value="item.value">
                  {{ item.label }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <Button variant="outline" class="h-11 gap-2 md:hidden" @click="openFilterSheet">
          <ListFilter class="h-4 w-4" />
          {{ t("openFilters") }}
          <Badge v-if="activeFilterCount" class="border-transparent bg-neutral-900 text-white">
            {{ activeFilterCount }}
          </Badge>
        </Button>
      </div>

      <p v-if="filtersActive && !loading && !failed" class="text-sm text-neutral-500" role="status">
        {{ t("filteredRequestCount").replace("{n}", String(total)) }}
      </p>

      <div v-if="loading" class="rounded-xl border border-neutral-200 bg-white p-3" aria-busy="true">
        <DataSkeleton variant="cards" :rows="5" />
      </div>
      <div
        v-else-if="failed"
        class="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-10 text-center"
      >
        <p class="text-sm text-neutral-600">{{ t("failedToLoadPurchasing") }}</p>
        <Button class="mt-4 h-11" variant="outline" @click="load">{{ t("retry") }}</Button>
      </div>
      <div
        v-else-if="orders.length === 0 && filtersActive"
        class="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-10 text-center"
      >
        <p class="text-sm text-neutral-600">{{ t("approvalsEmptyFiltered") }}</p>
        <Button class="mt-4 h-11" variant="outline" @click="resetFilters">{{ t("clearFilters") }}</Button>
      </div>
      <div
        v-else-if="orders.length === 0 && view === 'review'"
        class="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-10 text-center"
      >
        <ClipboardCheck class="mx-auto mb-2 h-8 w-8 text-neutral-300" />
        <p class="text-sm text-neutral-600">{{ t("reviewQueueClear") }}</p>
        <Button class="mt-4 h-11" variant="outline" @click="setView('all')">{{ t("viewAllRequests") }}</Button>
      </div>
      <div
        v-else-if="orders.length === 0"
        class="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-10 text-center text-sm text-neutral-500"
      >
        {{ t("approvalsEmpty") }}
      </div>

      <div v-else class="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <div class="space-y-3 p-3 md:hidden">
          <article
            v-for="row in orders"
            :key="row.id"
            class="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-4"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <RouterLink
                    :to="detailTo(row)"
                    class="font-mono text-sm font-semibold text-neutral-900 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400"
                    @click="rememberList"
                  >
                    {{ row.po_code }}
                  </RouterLink>
                  <span
                    v-if="row.urgency === 'high'"
                    class="inline-flex items-center gap-1 text-xs font-medium text-red-700"
                  >
                    <Flag class="h-3.5 w-3.5" aria-hidden="true" />
                    {{ labelUrgency(row.urgency) }}
                  </span>
                </div>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger
                  class="h-11 w-11 text-neutral-700 hover:bg-neutral-100"
                  :aria-label="t('moreActions')"
                >
                  <MoreHorizontal class="h-4 w-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem :disabled="exportingPoId !== null" @select="exportPo(row)">
                    <FileDown class="h-4 w-4" />
                    {{ t("exportPDF") }}
                  </DropdownMenuItem>
                  <DropdownMenuItem v-if="canEditRow(row)" @select="router.push({ name: 'PurchasingEdit', params: { id: row.id } })">
                    <Pencil class="h-4 w-4" />
                    {{ t("editPurchasing") }}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator v-if="canEditRow(row)" />
                  <DropdownMenuItem v-if="canEditRow(row)" variant="destructive" @select="askDelete(row)">
                    <Trash2 class="h-4 w-4" />
                    {{ t("delete") }}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div>
              <p class="line-clamp-2 text-sm font-medium text-neutral-900">{{ itemSummary(row).name }}</p>
              <p v-if="itemSummary(row).spec" class="mt-0.5 line-clamp-2 text-sm text-neutral-600">
                {{ itemSummary(row).spec }}
              </p>
              <RouterLink
                v-if="itemSummary(row).more"
                :to="detailTo(row, '#items')"
                class="mt-1 inline-block text-sm text-neutral-600 underline-offset-4 hover:underline"
                @click="rememberList"
              >
                {{ moreItemsLabel(itemSummary(row).more) }}
              </RouterLink>
            </div>
            <p class="text-sm text-neutral-500">
              <span v-if="view === 'all'" class="mr-2 inline-flex items-center gap-1.5 text-neutral-700">
                <span class="h-1.5 w-1.5 rounded-full" :class="statusDotClass(row.status)" aria-hidden="true" />
                {{ labelStatus(row.status) }}
              </span>
              {{ purposeLabel(row) }}
            </p>
            <p class="text-xs text-neutral-500">
              {{ row.requestor_name || "—" }}
              ·
              <span class="tabular-nums">{{ formatLocaleDateShort(row.request_date, locale) }}</span>
            </p>
            <Button
              v-if="row.canReview"
              class="h-11 w-full"
              @click="openReview(row)"
            >
              {{ t("reviewRequest") }}
            </Button>
          </article>
        </div>

        <table class="hidden w-full table-fixed text-left text-sm md:table">
          <colgroup>
            <col class="w-[22%]" />
            <col />
            <col class="w-[16%]" />
            <col class="w-32" />
            <col class="w-36" />
          </colgroup>
          <thead class="border-b border-neutral-200 text-xs font-medium text-neutral-500">
            <tr>
              <th class="px-4 py-3">{{ t("requestColumn") }}</th>
              <th class="px-4 py-3">{{ t("items") }}</th>
              <th class="px-4 py-3">{{ t("requestor") }}</th>
              <th class="px-4 py-3">{{ t("submittedDate") }}</th>
              <th class="px-4 py-3">{{ t("actionsColumn") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in orders"
              :key="row.id"
              class="border-b border-neutral-100 last:border-0"
            >
              <td class="px-4 py-3 align-top">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <RouterLink
                    :to="detailTo(row)"
                    class="break-all font-mono font-medium text-neutral-900 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400"
                    @click="rememberList"
                  >
                    {{ row.po_code }}
                  </RouterLink>
                  <span
                    v-if="row.urgency === 'high'"
                    class="inline-flex items-center gap-1 text-xs font-medium text-red-700"
                  >
                    <Flag class="h-3.5 w-3.5" aria-hidden="true" />
                    {{ labelUrgency(row.urgency) }}
                  </span>
                </div>
                <p class="mt-1 text-sm text-neutral-500">
                  <span v-if="view === 'all'" class="mr-2 inline-flex items-center gap-1.5 text-neutral-700">
                    <span class="h-1.5 w-1.5 rounded-full" :class="statusDotClass(row.status)" aria-hidden="true" />
                    {{ labelStatus(row.status) }}
                  </span>
                  {{ purposeLabel(row) }}
                </p>
              </td>
              <td class="px-4 py-3 align-top">
                <p class="break-words font-medium text-neutral-900">{{ itemSummary(row).name }}</p>
                <p v-if="itemSummary(row).spec" class="mt-0.5 break-words text-sm text-neutral-600">
                  {{ itemSummary(row).spec }}
                </p>
                <RouterLink
                  v-if="itemSummary(row).more"
                  :to="detailTo(row, '#items')"
                  class="mt-1 inline-block text-sm text-neutral-600 underline-offset-4 hover:underline"
                  @click="rememberList"
                >
                  {{ moreItemsLabel(itemSummary(row).more) }}
                </RouterLink>
              </td>
              <td class="max-w-[12rem] px-4 py-3 align-top">
                <p class="break-words font-medium text-neutral-900">{{ row.requestor_name || "—" }}</p>
              </td>
              <td class="whitespace-nowrap px-4 py-3 align-top tabular-nums text-neutral-600">
                {{ formatLocaleDateShort(row.request_date, locale) }}
              </td>
              <td class="px-4 py-3 align-top">
                <div class="flex items-center justify-end gap-1">
                  <Button
                    v-if="row.canReview"
                    size="sm"
                    class="h-8"
                    @click="openReview(row)"
                  >
                    {{ t("reviewRequest") }}
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      class="h-9 w-9 text-neutral-700 hover:bg-neutral-100"
                      :aria-label="t('moreActions')"
                    >
                      <MoreHorizontal class="h-4 w-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem :disabled="exportingPoId !== null" @select="exportPo(row)">
                        <FileDown class="h-4 w-4" />
                        {{ t("exportPDF") }}
                      </DropdownMenuItem>
                      <DropdownMenuItem v-if="canEditRow(row)" @select="router.push({ name: 'PurchasingEdit', params: { id: row.id } })">
                        <Pencil class="h-4 w-4" />
                        {{ t("editPurchasing") }}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator v-if="canEditRow(row)" />
                      <DropdownMenuItem v-if="canEditRow(row)" variant="destructive" @select="askDelete(row)">
                        <Trash2 class="h-4 w-4" />
                        {{ t("delete") }}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div
        v-if="!loading && !failed && total > 0"
        class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <p class="text-sm text-neutral-500" role="status">
          {{ t("filteredRequestCount").replace("{n}", String(total)) }}
        </p>
        <Pagination class="mx-0 w-auto justify-end" :label="t('listsPagination')">
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                :disabled="page <= 1"
                :label="t('previous')"
                @click="writeQuery({ page: page - 1 })"
              />
            </PaginationItem>
            <PaginationItem v-for="(item, index) in pageItems" :key="`${item.type}-${item.value ?? index}`">
              <PaginationLink
                v-if="item.type === 'page'"
                :is-active="item.value === page"
                @click="writeQuery({ page: item.value })"
              >
                {{ item.value }}
              </PaginationLink>
              <PaginationEllipsis v-else :label="t('paginationMore')" />
            </PaginationItem>
            <PaginationItem>
              <PaginationNext
                :disabled="page >= pageCount"
                :label="t('next')"
                @click="writeQuery({ page: page + 1 })"
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      </div>
    </div>

    <Dialog
      :open="showFilterModal"
      :title="t('openFilters')"
      class="max-w-lg"
      actions-class="grid w-full grid-cols-2 gap-2"
      @update:open="(v) => (showFilterModal = v)"
    >
      <div class="space-y-4">
        <div class="space-y-2">
          <Label>{{ t("filterUrgency") }}</Label>
          <Select :model-value="draftUrgency" :items="urgencyItems" @update:model-value="(v) => (draftUrgency = v || '')">
            <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="item in urgencyItems" :key="item.value || 'm-urgency'" :value="item.value">
                  {{ item.label }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div v-if="view === 'all'" class="space-y-2">
          <Label>{{ t("filterStatus") }}</Label>
          <Select :model-value="draftStatus" :items="statusItems" @update:model-value="(v) => (draftStatus = v || '')">
            <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="item in statusItems" :key="item.value || 'm-status'" :value="item.value">
                  {{ item.label }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div class="space-y-2">
          <Label>{{ t("filterCategory") }}</Label>
          <Select :model-value="draftCategory" :items="categoryItems" @update:model-value="(v) => (draftCategory = v || '')">
            <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="item in categoryItems" :key="item.value || 'm-category'" :value="item.value">
                  {{ item.label }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div class="space-y-2">
          <Label>{{ t("sortNewest") }}</Label>
          <Select :model-value="draftSort" :items="sortItems" @update:model-value="(v) => (draftSort = v || draftSort)">
            <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem v-for="item in sortItems" :key="item.value" :value="item.value">
                  {{ item.label }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>
      <template #actions>
        <Button variant="outline" class="h-11 w-full" @click="resetFilters">{{ t("resetFilters") }}</Button>
        <Button class="h-11 w-full" @click="applyMobileFilters">{{ t("applyFilters") }}</Button>
      </template>
    </Dialog>

    <ConfirmDialog
      :open="!!pendingDelete"
      :title="t('areYouSureDeletePurchasing')"
      :description="pendingDelete?.po_code || ''"
      :loading="deleting"
      @update:open="(v) => { if (!v) pendingDelete = null; }"
      @confirm="confirmDelete"
    />
  </AppShell>
</template>
