<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { ChevronRight, ClipboardCheck, Search } from "@lucide/vue";
import AppShell from "@/layouts/AppShell.vue";
import Badge from "@/components/ui/Badge.vue";
import Button from "@/components/ui/Button.vue";
import DataSkeleton from "@/components/ui/DataSkeleton.vue";
import Input from "@/components/ui/Input.vue";
import Label from "@/components/ui/Label.vue";
import Select from "@/components/ui/Select.vue";
import SelectContent from "@/components/ui/SelectContent.vue";
import SelectGroup from "@/components/ui/SelectGroup.vue";
import SelectItem from "@/components/ui/SelectItem.vue";
import SelectTrigger from "@/components/ui/SelectTrigger.vue";
import SelectValue from "@/components/ui/SelectValue.vue";
import { useI18n } from "@/composables/useI18n";
import { useToast } from "@/composables/useToast";
import api from "@/services/api";

const router = useRouter();
const { t } = useI18n();
const { showToast } = useToast();

const loading = ref(true);
const failed = ref(false);
const orders = ref([]);
const search = ref("");
const status = ref("pending");
let searchTimer = null;

const statusItems = computed(() => [
  { value: "pending", label: t("statusPending") },
  { value: "approved", label: t("statusApproved") },
  { value: "rejected", label: t("statusRejected") },
  { value: "all", label: t("filterAll") },
]);

const statusBadgeClass = (value) => {
  switch (value) {
    case "pending":
      return "border-transparent bg-sky-50 text-sky-700";
    case "approved":
      return "border-transparent bg-green-50 text-green-700";
    case "rejected":
      return "border-transparent bg-red-50 text-red-700";
    case "ordered":
      return "border-transparent bg-purple-50 text-purple-700";
    case "received":
      return "border-transparent bg-blue-50 text-blue-700";
    case "partial":
      return "border-transparent bg-amber-50 text-amber-700";
    default:
      return "border-transparent bg-neutral-100 text-neutral-700";
  }
};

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

const itemCountLabel = (row) =>
  t("itemCount").replace("{n}", String(row.items?.length || row.item_count || 0));

async function load() {
  try {
    loading.value = true;
    failed.value = false;
    const params = {};
    if (status.value && status.value !== "all") params.status = status.value;
    if (search.value.trim()) params.search = search.value.trim();
    const response = await api.getPurchasing(params);
    if (!response.success) throw new Error("load");
    orders.value = response.orders || [];
  } catch (error) {
    failed.value = true;
    showToast(error.response?.data?.error || t("failedToLoadPurchasing"), "error");
  } finally {
    loading.value = false;
  }
}

function openOrder(row) {
  if (!row?.id) return;
  router.push({ name: "PurchasingDetail", params: { id: row.id } });
}

watch(status, () => {
  load();
});

watch(search, () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => load(), 250);
});

onMounted(() => {
  load();
});
</script>

<template>
  <AppShell>
    <div class="space-y-6">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight text-neutral-900">
          {{ t("approvalsTitle") }}
        </h1>
        <p class="mt-1 text-sm text-neutral-500">{{ t("approvalsSubtitle") }}</p>
      </div>

      <div class="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div class="relative min-w-0 flex-1">
          <Search
            class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-neutral-400"
            aria-hidden="true"
          />
          <Input
            v-model="search"
            class="h-11 pl-9"
            :placeholder="t('approvalsSearch')"
            :aria-label="t('approvalsSearch')"
          />
        </div>
        <div class="w-full space-y-2 sm:w-52">
          <Label for="approval-status">{{ t("filterStatus") }}</Label>
          <Select
            :model-value="status"
            :items="statusItems"
            @update:model-value="(v) => (status = v)"
          >
            <SelectTrigger id="approval-status" class="h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem
                  v-for="item in statusItems"
                  :key="item.value || 'all'"
                  :value="item.value"
                >
                  {{ item.label }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div v-if="loading" class="rounded-xl border border-neutral-200 bg-white">
        <DataSkeleton :rows="6" :cols="5" />
      </div>
      <div
        v-else-if="failed"
        class="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-10 text-center"
      >
        <p class="text-sm text-neutral-600">{{ t("failedToLoadPurchasing") }}</p>
        <Button class="mt-4 h-11" variant="outline" @click="load">{{ t("retry") }}</Button>
      </div>
      <div
        v-else-if="orders.length === 0"
        class="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-10 text-center text-sm text-neutral-500"
      >
        <ClipboardCheck class="mx-auto mb-2 h-8 w-8 text-neutral-300" />
        {{ search.trim() || status !== "pending" ? t("approvalsEmptyFiltered") : t("approvalsEmpty") }}
      </div>
      <div v-else class="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <div class="space-y-3 p-3 md:hidden">
          <button
            v-for="row in orders"
            :key="row.id"
            type="button"
            class="flex w-full flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-4 text-left transition-transform duration-150 ease-out active:scale-[0.99]"
            @click="openOrder(row)"
          >
            <div class="flex items-start justify-between gap-2">
              <p class="font-mono text-sm font-semibold text-neutral-900">{{ row.po_code }}</p>
              <ChevronRight class="h-4 w-4 shrink-0 text-neutral-400" />
            </div>
            <p class="text-sm text-neutral-800">{{ row.requestor_name || "—" }}</p>
            <div class="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
              <span class="tabular-nums">{{ itemCountLabel(row) }}</span>
              <span class="font-mono">{{ row.request_date || "—" }}</span>
              <Badge :class="statusBadgeClass(row.status)">{{ labelStatus(row.status) }}</Badge>
            </div>
          </button>
        </div>
        <table class="hidden w-full text-left text-sm md:table">
          <thead class="border-b border-neutral-200 text-xs font-medium text-neutral-500">
            <tr>
              <th class="px-4 py-3">{{ t("poCode") }}</th>
              <th class="px-4 py-3">{{ t("requestor") }}</th>
              <th class="px-4 py-3">{{ t("items") }}</th>
              <th class="px-4 py-3">{{ t("requestDate") }}</th>
              <th class="px-4 py-3">{{ t("purchasingStatus") }}</th>
              <th class="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in orders"
              :key="row.id"
              tabindex="0"
              class="cursor-pointer border-b border-neutral-100 last:border-0 hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-neutral-400"
              @click="openOrder(row)"
              @keydown.enter.prevent="openOrder(row)"
            >
              <td class="px-4 py-3 font-mono font-medium text-neutral-900">{{ row.po_code }}</td>
              <td class="px-4 py-3 text-neutral-800">{{ row.requestor_name || "—" }}</td>
              <td class="px-4 py-3 tabular-nums text-neutral-700">{{ itemCountLabel(row) }}</td>
              <td class="px-4 py-3 font-mono text-xs text-neutral-500">{{ row.request_date || "—" }}</td>
              <td class="px-4 py-3">
                <Badge :class="statusBadgeClass(row.status)">{{ labelStatus(row.status) }}</Badge>
              </td>
              <td class="px-4 py-3 text-right">
                <ChevronRight class="ml-auto h-4 w-4 text-neutral-400" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </AppShell>
</template>
