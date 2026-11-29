<script setup>
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, Plus, Trash2 } from "@lucide/vue";
import AppShell from "@/layouts/AppShell.vue";
import Button from "@/components/ui/Button.vue";
import Card from "@/components/ui/Card.vue";
import ConfirmDialog from "@/components/ui/ConfirmDialog.vue";
import Dialog from "@/components/ui/Dialog.vue";
import Field from "@/components/ui/Field.vue";
import FieldDescription from "@/components/ui/FieldDescription.vue";
import FieldLabel from "@/components/ui/FieldLabel.vue";
import DataSkeleton from "@/components/ui/DataSkeleton.vue";
import Input from "@/components/ui/Input.vue";
import Pagination from "@/components/ui/pagination/Pagination.vue";
import PaginationContent from "@/components/ui/pagination/PaginationContent.vue";
import PaginationEllipsis from "@/components/ui/pagination/PaginationEllipsis.vue";
import PaginationItem from "@/components/ui/pagination/PaginationItem.vue";
import PaginationLink from "@/components/ui/pagination/PaginationLink.vue";
import PaginationNext from "@/components/ui/pagination/PaginationNext.vue";
import PaginationPrevious from "@/components/ui/pagination/PaginationPrevious.vue";
import { useMinMd } from "@/composables/useMinMd";
import Combobox from "@/components/ui/Combobox.vue";
import Label from "@/components/ui/Label.vue";
import Select from "@/components/ui/Select.vue";
import SelectContent from "@/components/ui/SelectContent.vue";
import SelectGroup from "@/components/ui/SelectGroup.vue";
import SelectItem from "@/components/ui/SelectItem.vue";
import SelectTrigger from "@/components/ui/SelectTrigger.vue";
import SelectValue from "@/components/ui/SelectValue.vue";
import { useI18n } from "@/composables/useI18n";
import { useCompanies } from "@/composables/useCompanies";
import { useToast } from "@/composables/useToast";
import api from "@/services/api";
import { formatCurrency, formatLocaleDate } from "@/utils/formatters";
import {
  listPageClass,
  listScrollClass,
  listSectionClass,
  listTableScrollClass,
  scrollListPageToTop,
} from "@/utils/listViewport";
import { paginationItems } from "@/utils/pagination";

const router = useRouter();
const { t, locale } = useI18n();
const { showToast } = useToast();
const { companyFilterItems, loadCompanies } = useCompanies();

const currentUser = computed(() => {
  try {
    return JSON.parse(localStorage.getItem("user") || "{}");
  } catch {
    return {};
  }
});
const isManagement = computed(() => currentUser.value.role === "management");
const isFinance = computed(() => currentUser.value.role === "finance");
const isStakeholder = computed(() => currentUser.value.role === "stakeholder");
const isSuperadmin = computed(() => currentUser.value.role === "superadmin");
const canViewAllLists = computed(
  () =>
    isManagement.value ||
    isFinance.value ||
    isStakeholder.value ||
    isSuperadmin.value,
);
/** user / admin / management / finance — same create flow as a normal user (own lists). */
const canCreateLists = computed(() =>
  ["user", "admin", "management", "finance"].includes(
    currentUser.value.role,
  ),
);
const canDeleteLists = computed(
  () => !isStakeholder.value && !isSuperadmin.value,
);
/** Delete only own lists unless management (company-wide). */
const canDeleteList = (list) => {
  if (!canDeleteLists.value) return false;
  if (isManagement.value) return true;
  return Number(list?.userId) === Number(currentUser.value.id);
};
const listTableColspan = computed(() => {
  let cols = 5; // id + name + total + createdAt + status
  if (canViewAllLists.value) cols += 1;
  if (isSuperadmin.value) cols += 1;
  if (showListActions.value) cols += 1;
  return cols;
});
const showListActions = computed(
  () => canDeleteLists.value || isSuperadmin.value,
);
const canUpdateListStatus = (list) => {
  if (isStakeholder.value) return false;
  if (isSuperadmin.value || isManagement.value) return true;
  return Number(list?.userId) === Number(currentUser.value.id);
};

const PAGE_SIZE = 20;
const LIST_VIEW_KEY = "whtb.reimbursement.listView";
const SORT_KEYS = new Set(["id", "createdAt", "owner", "total", "status"]);

const readListView = () => {
  try {
    const raw = JSON.parse(localStorage.getItem(LIST_VIEW_KEY) || "null");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
};

const storedId = (value) => (/^\d+$/.test(String(value ?? "")) ? String(value) : "");
const storedPage = (value) => {
  const pageNumber = Number.parseInt(value, 10);
  return Number.isFinite(pageNumber) && pageNumber > 0 ? pageNumber : 1;
};

const savedListView = readListView();

const loading = ref(false);
const lists = ref([]);
const total = ref(0);
const page = ref(storedPage(savedListView.page));
const desktopList = useMinMd();
const loadError = ref("");
const newListName = ref("");
const nameError = ref("");
const nameInput = ref(null);
const showCreate = ref(false);
const creating = ref(false);
const companyFilter = ref(storedId(savedListView.companyFilter));
const ownerFilter = ref(storedId(savedListView.ownerFilter));
const statusFilter = ref(
  savedListView.statusFilter === "progress" || savedListView.statusFilter === "done"
    ? savedListView.statusFilter
    : "",
);
const owners = ref([]);
const sortKey = ref(SORT_KEYS.has(savedListView.sortKey) ? savedListView.sortKey : "createdAt");
const sortDir = ref(savedListView.sortDir === "asc" ? "asc" : "desc");
const showDeleteModal = ref(false);
const pendingDeleteList = ref(null);
const deleting = ref(false);
let loadSeq = 0;

const saveListView = () => {
  try {
    localStorage.setItem(
      LIST_VIEW_KEY,
      JSON.stringify({
        sortKey: sortKey.value,
        sortDir: sortDir.value,
        companyFilter: companyFilter.value,
        ownerFilter: ownerFilter.value,
        statusFilter: statusFilter.value,
        page: page.value,
      }),
    );
  } catch {
    // Private mode can block storage. The current view still works for this visit.
  }
};

const formatCreatedAt = (value) => formatLocaleDate(value, locale.value);
const formatListTotal = (value) => formatCurrency(Number(value) || 0, "IDR");

const ownerFilterItems = computed(() => [
  { value: "", label: t("filterAllOwners") },
  ...owners.value.map((owner) => ({
    value: String(owner.id),
    label: owner.name ? `${owner.name} (${owner.email})` : owner.email,
  })),
]);

const hasListFilters = computed(
  () => Boolean(companyFilter.value || ownerFilter.value || statusFilter.value),
);
const statusFilterItems = computed(() => [
  { value: "", label: t("filterAllStatuses") },
  { value: "progress", label: t("statusProgress") },
  { value: "done", label: t("statusDone") },
]);

const compareLists = (a, b) => {
  const dir = sortDir.value === "asc" ? 1 : -1;
  if (sortKey.value === "id") return (Number(a.id) - Number(b.id)) * dir;
  if (sortKey.value === "total") return ((Number(a.total) || 0) - (Number(b.total) || 0)) * dir;
  if (sortKey.value === "status") {
    const rank = (row) => (row.status === "done" ? 1 : 0);
    return (rank(a) - rank(b)) * dir;
  }
  if (sortKey.value === "owner") {
    const av = (a.ownerName || a.ownerEmail || "").toLowerCase();
    const bv = (b.ownerName || b.ownerEmail || "").toLowerCase();
    return av.localeCompare(bv) * dir;
  }
  return String(a.createdAt || "").localeCompare(String(b.createdAt || "")) * dir;
};

const statusLabel = (status) => t(status === "done" ? "statusDone" : "statusProgress");
const statusItems = computed(() => [
  { value: "progress", label: t("statusProgress") },
  { value: "done", label: t("statusDone") },
]);
const statusSavingId = ref(null);

const pageCount = computed(() =>
  Math.max(1, Math.ceil((total.value || 0) / PAGE_SIZE) || 1),
);
const pageItems = computed(() => paginationItems(page.value, pageCount.value));
const rangeLabel = computed(() => {
  const start = total.value === 0 ? 0 : (page.value - 1) * PAGE_SIZE + 1;
  const end = total.value === 0 ? 0 : Math.min(total.value, page.value * PAGE_SIZE);
  return t("listsRange")
    .replaceAll("{start}", String(start))
    .replaceAll("{end}", String(end))
    .replaceAll("{total}", String(total.value));
});

const loadLists = async () => {
  const seq = ++loadSeq;
  try {
    loading.value = true;
    loadError.value = "";
    const params = {
      page: page.value,
      pageSize: PAGE_SIZE,
    };
    params.sort = sortKey.value;
    params.dir = sortDir.value;
    if (statusFilter.value) params.status = statusFilter.value;
    if (isSuperadmin.value && companyFilter.value) {
      params.companyId = companyFilter.value;
    }
    if (canViewAllLists.value && ownerFilter.value) {
      params.ownerId = ownerFilter.value;
    }
    const response = await api.getLists(params);
    if (seq !== loadSeq) return;
    if (!response.success) {
      loadError.value = t("failedToLoadLists");
      showToast(t("failedToLoadLists"), "error");
      return;
    }
    let rows = response.lists.map((list) => ({
      id: list.id,
      name: list.name,
      createdAt: list.createdAt,
      userId: list.userId,
      ownerName: list.ownerName,
      ownerEmail: list.ownerEmail,
      companyName: list.companyName,
      total: list.total,
      status: list.status === "done" ? "done" : "progress",
    }));
    const serverTotal = Number(response.total);
    const serverPaged =
      Number.isFinite(serverTotal) && rows.length <= PAGE_SIZE && serverTotal >= rows.length;
    if (!serverPaged && rows.length > PAGE_SIZE) {
      if (statusFilter.value) {
        rows = rows.filter((list) => list.status === statusFilter.value);
      }
      if (canViewAllLists.value && ownerFilter.value) {
        rows = rows.filter((list) => String(list.userId) === String(ownerFilter.value));
      }
      rows.sort(compareLists);
      total.value = rows.length;
      const start = (page.value - 1) * PAGE_SIZE;
      lists.value = rows.slice(start, start + PAGE_SIZE);
    } else {
      total.value = Number.isFinite(serverTotal) ? serverTotal : rows.length;
      lists.value = rows;
    }
    if (Array.isArray(response.owners)) owners.value = response.owners;
    const pages = Math.max(1, Math.ceil(total.value / PAGE_SIZE) || 1);
    if (page.value > pages) {
      page.value = pages;
      loading.value = false;
      return loadLists();
    }
  } catch {
    if (seq !== loadSeq) return;
    loadError.value = t("failedToLoadLists");
    showToast(t("failedToLoadLists"), "error");
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
};

const clearListFilters = async () => {
  companyFilter.value = "";
  ownerFilter.value = "";
  statusFilter.value = "";
  page.value = 1;
  await loadLists();
};

const toggleSort = async (key) => {
  if (sortKey.value === key) {
    sortDir.value = sortDir.value === "asc" ? "desc" : "asc";
  } else {
    sortKey.value = key;
    sortDir.value = key === "owner" || key === "status" ? "asc" : "desc";
  }
  page.value = 1;
  await loadLists();
};

const sortIcon = (key) => {
  if (sortKey.value !== key) return ArrowUpDown;
  return sortDir.value === "asc" ? ArrowUp : ArrowDown;
};

const sortAria = (key) => {
  if (sortKey.value !== key) return "none";
  return sortDir.value === "asc" ? "ascending" : "descending";
};

const goToPage = (next) => {
  if (loading.value) return;
  const pageNumber = Math.min(pageCount.value, Math.max(1, next));
  if (pageNumber === page.value) return;
  page.value = pageNumber;
  scrollListPageToTop();
  loadLists();
};

const focusNameInput = async () => {
  await nextTick();
  const el = nameInput.value?.$el;
  if (el instanceof HTMLElement) el.focus();
};

const closeCreate = () => {
  if (creating.value) return;
  showCreate.value = false;
};

const createList = async () => {
  if (!canCreateLists.value || creating.value) return;

  const name = newListName.value.trim();
  if (!name) {
    nameError.value = t("pleaseEnterListName");
    await focusNameInput();
    return;
  }

  nameError.value = "";
  creating.value = true;
  try {
    const response = await api.createList(name);
    if (response.success) {
      showToast(`${t("createdNewList")}: ${response.list.name}`, "success");
      newListName.value = "";
      showCreate.value = false;
      await router.push(`/lists/${response.list.id}`);
      return;
    }
    showToast(t("failedToCreateList"), "error");
  } catch {
    showToast(t("failedToCreateList"), "error");
  } finally {
    creating.value = false;
  }
};

watch(showCreate, (open) => {
  if (open) focusNameInput();
});

const openList = (id) => {
  router.push(`/lists/${id}`);
};

const updateListStatus = async (list, status) => {
  if (!canUpdateListStatus(list) || !status || list.status === status) return;
  statusSavingId.value = list.id;
  try {
    const response = await api.updateList(list.id, { status });
    if (!response.success) throw new Error("failed");
    list.status = status;
    if (sortKey.value === "status" || (statusFilter.value && statusFilter.value !== status)) {
      await loadLists();
    }
  } catch {
    showToast(t("failedToUpdateStatus"), "error");
    await loadLists();
  } finally {
    statusSavingId.value = null;
  }
};

const requestDeleteList = (list) => {
  if (!canDeleteList(list) || list.status === "done") return;
  pendingDeleteList.value = list;
  showDeleteModal.value = true;
};

const cancelDeleteList = () => {
  showDeleteModal.value = false;
  pendingDeleteList.value = null;
};

const confirmDeleteList = async () => {
  if (!pendingDeleteList.value?.id) return;

  try {
    deleting.value = true;
    const response = await api.deleteList(pendingDeleteList.value.id);
    if (response.success) {
      showDeleteModal.value = false;
      pendingDeleteList.value = null;
      if (lists.value.length === 1 && page.value > 1) page.value -= 1;
      await loadLists();
      showToast(t("listDeleted"), "success");
    }
  } catch {
    showToast(t("failedToDeleteList"), "error");
  } finally {
    deleting.value = false;
  }
};

watch([sortKey, sortDir, companyFilter, ownerFilter, statusFilter, page], saveListView);

onMounted(async () => {
  if (isSuperadmin.value) {
    await loadCompanies();
  }
  await loadLists();
});
</script>

<template>
  <AppShell>
    <div :class="listPageClass">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div class="flex flex-col gap-1">
          <h1 class="text-2xl font-semibold text-neutral-900">
            {{ t("listsTitle") }}
          </h1>
          <p class="text-sm text-neutral-500">
            {{ t("listsSubtitle") }}
            <span class="font-mono text-neutral-700">
              · {{ total }} {{ t("listsCount") }}
            </span>
          </p>
        </div>
        <Button
          v-if="canCreateLists"
          type="button"
          class="h-11 w-full shrink-0 sm:w-auto"
          @click="showCreate = true"
        >
          <Plus class="h-4 w-4" />
          {{ t("createNewList") }}
        </Button>
      </div>

      <div :class="listSectionClass">
        <div class="rounded-xl border border-neutral-200 bg-white p-4">
          <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p class="text-sm font-medium text-neutral-900">{{ t("listFilters") }}</p>
            <Button
              v-if="hasListFilters"
              type="button"
              size="sm"
              variant="ghost"
              @click="clearListFilters"
            >
              {{ t("clearFilters") }}
            </Button>
          </div>
          <div class="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div v-if="isSuperadmin" class="w-full max-w-md space-y-2">
              <Label>{{ t("filterCompany") }}</Label>
              <Select
                :model-value="companyFilter"
                :items="companyFilterItems"
                :placeholder="t('filterAllCompanies')"
                @update:model-value="
                  async (v) => {
                    companyFilter = v ?? '';
                    ownerFilter = '';
                    page = 1;
                    await loadLists();
                  }
                "
              >
                <SelectTrigger class="h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem
                      v-for="item in companyFilterItems"
                      :key="item.value || 'all-companies'"
                      :value="item.value"
                    >
                      {{ item.label }}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <div v-if="canViewAllLists" class="w-full max-w-md space-y-2">
              <Label>{{ t("filterOwner") }}</Label>
              <Combobox
                :model-value="ownerFilter"
                :items="ownerFilterItems"
                :placeholder="t('filterAllOwners')"
                :search-placeholder="t('searchOwner')"
                :empty-text="t('noOwnerResults')"
                show-clear
                @update:model-value="
                  async (v) => {
                    ownerFilter = v ?? '';
                    page = 1;
                    await loadLists();
                  }
                "
              />
            </div>
            <div class="w-full max-w-xs space-y-2">
              <Label>{{ t("filterStatus") }}</Label>
              <Select
                :model-value="statusFilter"
                :items="statusFilterItems"
                :placeholder="t('filterAllStatuses')"
                @update:model-value="
                  async (v) => {
                    statusFilter = v ?? '';
                    page = 1;
                    await loadLists();
                  }
                "
              >
                <SelectTrigger class="h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem
                      v-for="item in statusFilterItems"
                      :key="item.value || 'all-statuses'"
                      :value="item.value"
                    >
                      {{ item.label }}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <div
          v-if="loadError && !loading"
          role="alert"
          class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <p>{{ loadError }}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="mt-2"
            @click="loadLists"
          >
            {{ t("retry") }}
          </Button>
        </div>

        <!-- Mobile: card list (shadcn Item-style rows) -->
        <div v-else-if="!desktopList" :class="listScrollClass">
          <DataSkeleton v-if="loading" variant="cards" :rows="5" />
          <div
            v-else-if="lists.length === 0"
            class="rounded-xl border border-neutral-200 bg-white px-4 py-8 text-center text-sm text-neutral-500"
          >
            {{ hasListFilters ? t("noListsFiltered") : t("noLists") }}
          </div>
          <template v-else>
            <div
              v-for="list in lists"
              :key="list.id"
              class="flex w-full items-start gap-3 rounded-xl border p-4 text-left transition-[transform,background-color] duration-150 ease-out active:scale-[0.99]"
              :class="list.status === 'done' ? 'border-green-200 bg-green-50 active:bg-green-100' : 'border-neutral-200 bg-white active:bg-neutral-50'"
              role="button"
              tabindex="0"
              @click="openList(list.id)"
              @keydown.enter.prevent="openList(list.id)"
            >
              <div class="min-w-0 flex-1 space-y-1.5">
                <p class="font-mono text-xs text-neutral-500">
                  #{{ list.id }}
                </p>
                <p class="truncate font-medium text-neutral-900">
                  {{ list.name }}
                </p>
                <p
                  v-if="isSuperadmin && list.companyName"
                  class="truncate text-sm text-neutral-600"
                >
                  {{ list.companyName }}
                </p>
                <div
                  v-if="canViewAllLists"
                  class="min-w-0 text-sm text-neutral-600"
                >
                  <span class="font-medium text-neutral-800">{{
                    list.ownerName || "—"
                  }}</span>
                  <span
                    v-if="list.ownerEmail"
                    class="mt-0.5 block truncate text-xs text-neutral-500"
                  >
                    {{ list.ownerEmail }}
                  </span>
                </div>
                <p class="font-mono text-xs text-neutral-500">
                  {{ formatCreatedAt(list.createdAt) }}
                </p>
                <p
                  class="text-sm font-medium"
                  :class="list.status === 'done' ? 'text-green-800' : 'text-neutral-600'"
                >
                  {{ statusLabel(list.status) }}
                </p>
              </div>
              <div class="flex shrink-0 flex-col items-end gap-2" @click.stop>
                <p class="font-mono text-sm tabular-nums text-neutral-900">
                  {{ formatListTotal(list.total) }}
                </p>
                <Select
                  v-if="canUpdateListStatus(list)"
                  :model-value="list.status"
                  :items="statusItems"
                  :disabled="statusSavingId === list.id"
                  @update:model-value="(value) => updateListStatus(list, value)"
                >
                  <SelectTrigger class="h-9 w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem
                        v-for="item in statusItems"
                        :key="item.value"
                        :value="item.value"
                      >
                        {{ item.label }}
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              <div class="flex items-center gap-1">
                <Button
                  v-if="canDeleteList(list) && list.status !== 'done'"
                  variant="ghost"
                  size="icon-sm"
                  class="text-red-600 hover:bg-red-50 hover:text-red-700"
                  :aria-label="t('deleteList')"
                  :title="t('deleteList')"
                  @click.stop="requestDeleteList(list)"
                >
                  <Trash2 class="h-4 w-4" aria-hidden="true" />
                  <span class="sr-only">{{ t("deleteList") }}</span>
                </Button>
                <ChevronRight class="h-4 w-4 text-neutral-400" />
              </div>
              </div>
            </div>
          </template>
        </div>

        <!-- Desktop: table -->
        <div
          v-else-if="loading && desktopList"
          class="overflow-hidden"
        >
          <DataSkeleton variant="table" :rows="6" :cols="listTableColspan" />
        </div>
        <Card
          v-else-if="desktopList"
          class="overflow-hidden p-0"
        >
          <div :class="listTableScrollClass">
            <table class="w-full min-w-max text-sm">
              <thead class="border-b border-neutral-200 bg-neutral-50">
                <tr class="text-left">
                  <th
                    class="whitespace-nowrap px-4 py-3 font-medium text-neutral-500"
                    :aria-sort="sortAria('id')"
                  >
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-md transition-[transform,color] duration-150 ease-out hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-neutral-400 active:scale-[0.97] motion-reduce:active:scale-100"
                      @click="toggleSort('id')"
                    >
                      {{ t("listId") }}
                      <component :is="sortIcon('id')" class="h-3.5 w-3.5" />
                    </button>
                  </th>
                  <th class="whitespace-nowrap px-4 py-3 font-medium text-neutral-500">
                    {{ t("newListName") }}
                  </th>
                  <th
                    v-if="isSuperadmin"
                    class="whitespace-nowrap px-4 py-3 font-medium text-neutral-500"
                  >
                    {{ t("filterCompany") }}
                  </th>
                  <th
                    v-if="canViewAllLists"
                    class="whitespace-nowrap px-4 py-3 font-medium text-neutral-500"
                    :aria-sort="sortAria('owner')"
                  >
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-md transition-[transform,color] duration-150 ease-out hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-neutral-400 active:scale-[0.97] motion-reduce:active:scale-100"
                      @click="toggleSort('owner')"
                    >
                      {{ t("listOwner") }}
                      <component :is="sortIcon('owner')" class="h-3.5 w-3.5" />
                    </button>
                  </th>
                  <th
                    class="whitespace-nowrap px-4 py-3 text-right font-medium text-neutral-500"
                    :aria-sort="sortAria('total')"
                  >
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-md transition-[transform,color] duration-150 ease-out hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-neutral-400 active:scale-[0.97] motion-reduce:active:scale-100"
                      @click="toggleSort('total')"
                    >
                      {{ t("total") }}
                      <component :is="sortIcon('total')" class="h-3.5 w-3.5" />
                    </button>
                  </th>
                  <th
                    class="whitespace-nowrap px-4 py-3 font-medium text-neutral-500"
                    :aria-sort="sortAria('createdAt')"
                  >
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-md transition-[transform,color] duration-150 ease-out hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-neutral-400 active:scale-[0.97] motion-reduce:active:scale-100"
                      @click="toggleSort('createdAt')"
                    >
                      {{ t("createdAt") }}
                      <component :is="sortIcon('createdAt')" class="h-3.5 w-3.5" />
                    </button>
                  </th>
                  <th
                    class="whitespace-nowrap px-4 py-3 font-medium text-neutral-500"
                    :aria-sort="sortAria('status')"
                  >
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-md transition-[transform,color] duration-150 ease-out hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-neutral-400 active:scale-[0.97] motion-reduce:active:scale-100"
                      @click="toggleSort('status')"
                    >
                      {{ t("status") }}
                      <component :is="sortIcon('status')" class="h-3.5 w-3.5" />
                    </button>
                  </th>
                  <th
                    v-if="showListActions"
                    class="whitespace-nowrap px-4 py-3 text-right font-medium text-neutral-500"
                  >
                    {{ t("tableAction") }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-if="lists.length === 0">
                  <td
                    :colspan="listTableColspan"
                    class="px-4 py-8 text-center text-neutral-500"
                  >
                    {{ hasListFilters ? t("noListsFiltered") : t("noLists") }}
                  </td>
                </tr>
                <tr
                  v-for="list in lists"
                  :key="list.id"
                  class="cursor-pointer border-b last:border-0"
                  :class="list.status === 'done' ? 'border-green-100 bg-green-50 hover:bg-green-100' : 'border-neutral-100 hover:bg-neutral-50'"
                  @click="openList(list.id)"
                >
                  <td class="whitespace-nowrap px-4 py-3 font-mono text-neutral-600">
                    #{{ list.id }}
                  </td>
                  <td class="whitespace-nowrap px-4 py-3 font-medium text-neutral-900">
                    {{ list.name }}
                  </td>
                  <td
                    v-if="isSuperadmin"
                    class="whitespace-nowrap px-4 py-3 text-neutral-600"
                  >
                    {{ list.companyName || "—" }}
                  </td>
                  <td
                    v-if="canViewAllLists"
                    class="whitespace-nowrap px-4 py-3 text-neutral-600"
                  >
                    <div class="font-medium text-neutral-900">
                      {{ list.ownerName || "—" }}
                    </div>
                    <div class="text-xs text-neutral-500">
                      {{ list.ownerEmail || "" }}
                    </div>
                  </td>
                  <td class="whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums text-neutral-900">
                    {{ formatListTotal(list.total) }}
                  </td>
                  <td class="whitespace-nowrap px-4 py-3 font-mono text-neutral-600">
                    {{ formatCreatedAt(list.createdAt) }}
                  </td>
                  <td class="whitespace-nowrap px-4 py-3">
                    <span
                      class="inline-flex h-7 items-center rounded-full px-2.5 text-xs font-medium"
                      :class="list.status === 'done' ? 'bg-green-700 text-white' : 'bg-neutral-100 text-neutral-700'"
                    >
                      {{ statusLabel(list.status) }}
                    </span>
                  </td>
                  <td
                    v-if="showListActions"
                    class="whitespace-nowrap px-4 py-3"
                    @click.stop
                  >
                    <div class="flex items-center justify-end gap-2">
                      <Select
                        v-if="canUpdateListStatus(list)"
                        :model-value="list.status"
                        :items="statusItems"
                        :disabled="statusSavingId === list.id"
                        @update:model-value="(value) => updateListStatus(list, value)"
                      >
                        <SelectTrigger class="h-9 w-40">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem
                              v-for="item in statusItems"
                              :key="item.value"
                              :value="item.value"
                            >
                              {{ item.label }}
                            </SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                      <Button
                        v-if="canDeleteList(list) && list.status !== 'done'"
                        variant="ghost"
                        size="icon-sm"
                        class="text-red-600 hover:bg-red-50 hover:text-red-700"
                        :aria-label="t('deleteList')"
                        :title="t('deleteList')"
                        @click.stop="requestDeleteList(list)"
                      >
                        <Trash2 class="h-4 w-4" aria-hidden="true" />
                        <span class="sr-only">{{ t("deleteList") }}</span>
                      </Button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
        <div
          v-if="!loading && !loadError"
          class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p class="text-sm text-neutral-500" role="status">{{ rangeLabel }}</p>
          <Pagination class="mx-0 w-auto justify-end" :label="t('listsPagination')">
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious
                  :disabled="page <= 1"
                  :label="t('previous')"
                  @click="goToPage(page - 1)"
                />
              </PaginationItem>
              <PaginationItem
                v-for="(item, index) in pageItems"
                :key="`${item.type}-${item.value ?? index}`"
              >
                <PaginationLink
                  v-if="item.type === 'page'"
                  :is-active="item.value === page"
                  @click="goToPage(item.value)"
                >
                  {{ item.value }}
                </PaginationLink>
                <PaginationEllipsis v-else :label="t('paginationMore')" />
              </PaginationItem>
              <PaginationItem>
                <PaginationNext
                  :disabled="page >= pageCount"
                  :label="t('next')"
                  @click="goToPage(page + 1)"
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </div>
      </div>
    </div>

    <Dialog
      :open="showCreate"
      :title="t('createNewList')"
      class="max-w-md"
      actions-class="grid w-full grid-cols-1 gap-2 sm:grid-cols-2"
      @update:open="(open) => !open && closeCreate()"
    >
      <form id="create-list" @submit.prevent="createList">
        <Field :invalid="!!nameError">
          <FieldLabel for="new-list">{{ t("newListName") }}</FieldLabel>
          <Input
            id="new-list"
            ref="nameInput"
            v-model="newListName"
            :placeholder="t('newListName')"
            :disabled="creating"
            :aria-invalid="nameError ? true : undefined"
            :aria-describedby="nameError ? 'new-list-error' : undefined"
            @update:model-value="nameError = ''"
          />
          <FieldDescription v-if="nameError" id="new-list-error" role="alert">
            {{ nameError }}
          </FieldDescription>
        </Field>
      </form>
      <template #actions>
        <Button
          type="button"
          variant="outline"
          class="h-11 w-full"
          :disabled="creating"
          @click="closeCreate"
        >
          {{ t("cancel") }}
        </Button>
        <Button
          type="submit"
          form="create-list"
          class="h-11 w-full"
          :loading="creating"
        >
          {{ t("createNewList") }}
        </Button>
      </template>
    </Dialog>

    <ConfirmDialog
      :open="showDeleteModal"
      :title="t('deleteList')"
      :description="t('areYouSureDeleteList')"
      :loading="deleting"
      @update:open="(v) => !v && cancelDeleteList()"
      @confirm="confirmDeleteList"
      @cancel="cancelDeleteList"
    >
      <div v-if="pendingDeleteList" class="space-y-2 text-sm">
        <div class="flex justify-between gap-4">
          <span class="text-neutral-500">{{ t("newListName") }}</span>
          <span class="font-medium text-right">{{ pendingDeleteList.name }}</span>
        </div>
        <div
          v-if="canViewAllLists && (pendingDeleteList.ownerName || pendingDeleteList.ownerEmail)"
          class="flex justify-between gap-4"
        >
          <span class="text-neutral-500">{{ t("listOwner") }}</span>
          <span class="text-right">
            <span class="block font-medium">{{
              pendingDeleteList.ownerName || "—"
            }}</span>
            <span
              v-if="pendingDeleteList.ownerEmail"
              class="block text-xs text-neutral-500"
            >
              {{ pendingDeleteList.ownerEmail }}
            </span>
          </span>
        </div>
        <div class="flex justify-between gap-4">
          <span class="text-neutral-500">{{ t("createdAt") }}</span>
          <span class="font-mono font-medium">{{
            formatCreatedAt(pendingDeleteList.createdAt)
          }}</span>
        </div>
      </div>
    </ConfirmDialog>
  </AppShell>
</template>
