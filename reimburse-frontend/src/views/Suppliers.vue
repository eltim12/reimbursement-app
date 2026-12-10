<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ArrowLeft, Pencil, Plus, Search, Store, Trash2 } from "@lucide/vue";
import AppShell from "@/layouts/AppShell.vue";
import Badge from "@/components/ui/Badge.vue";
import Button from "@/components/ui/Button.vue";
import Card from "@/components/ui/Card.vue";
import CardContent from "@/components/ui/CardContent.vue";
import CardHeader from "@/components/ui/CardHeader.vue";
import CardTitle from "@/components/ui/CardTitle.vue";
import ConfirmDialog from "@/components/ui/ConfirmDialog.vue";
import DataSkeleton from "@/components/ui/DataSkeleton.vue";
import Fact from "@/components/ui/Fact.vue";
import FactGrid from "@/components/ui/FactGrid.vue";
import Input from "@/components/ui/Input.vue";
import Label from "@/components/ui/Label.vue";
import Select from "@/components/ui/Select.vue";
import SelectContent from "@/components/ui/SelectContent.vue";
import SelectGroup from "@/components/ui/SelectGroup.vue";
import SelectItem from "@/components/ui/SelectItem.vue";
import SelectTrigger from "@/components/ui/SelectTrigger.vue";
import SelectValue from "@/components/ui/SelectValue.vue";
import Tabs from "@/components/ui/Tabs.vue";
import TabsContent from "@/components/ui/TabsContent.vue";
import TabsList from "@/components/ui/TabsList.vue";
import TabsTrigger from "@/components/ui/TabsTrigger.vue";
import { useCompanies } from "@/composables/useCompanies";
import { useI18n } from "@/composables/useI18n";
import { useToast } from "@/composables/useToast";
import api from "@/services/api";
import { formatLocaleDate } from "@/utils/formatters";
import { pickLocaleFromBilingual } from "@/utils/translator";

const route = useRoute();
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
const isSuperadmin = computed(() => currentUser.value.role === "superadmin");
const canManage = computed(() => {
  const role = currentUser.value.role;
  if (role === "stakeholder") return false;
  if (role === "superadmin") return true;
  return ["finance", "management", "admin"].includes(role) || !!currentUser.value.purchasing_editor;
});

const isList = computed(() => route.name === "Suppliers");
const isNew = computed(() => route.name === "SupplierNew");
const isEdit = computed(() => route.name === "SupplierEdit");
const isForm = computed(() => isNew.value || isEdit.value);
const isDetail = computed(() => route.name === "SupplierDetail");

const loading = ref(false);
const saving = ref(false);
const loadError = ref("");
const suppliers = ref([]);
const supplier = ref(null);
const search = ref("");
const companyId = ref("");
const showDelete = ref(false);
const deleting = ref(false);
const nameError = ref("");
const emailError = ref("");

const emptyForm = () => ({
  name: "",
  description: "",
  sales_name: "",
  sales_phone: "",
  sales_email: "",
  finance_name: "",
  finance_phone: "",
  finance_email: "",
});
const form = ref(emptyForm());

const detailTab = computed(() => {
  const value = String(route.query.tab || "detail");
  return ["detail", "purchases", "goods"].includes(value) ? value : "detail";
});

function setDetailTab(value) {
  const query = { ...route.query };
  if (!value || value === "detail") delete query.tab;
  else query.tab = value;
  router.replace({ name: "SupplierDetail", params: route.params, query });
}

function companyParams() {
  if (isSuperadmin.value && companyId.value) return { companyId: companyId.value };
  return {};
}

function displayLocalized(text) {
  if (!text || !String(text).trim()) return "";
  return pickLocaleFromBilingual(text, locale.value) || String(text).trim();
}

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return suppliers.value;
  return suppliers.value.filter((row) =>
    [row.name, row.sales_name, row.sales_email, row.finance_name, row.finance_email]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(q),
  );
});

const statusLabel = (status) => {
  const key = {
    pending: "statusPending",
    approved: "statusApproved",
    ordered: "statusOrdered",
    received: "statusReceived",
    rejected: "statusRejected",
    partial: "statusPartial",
  }[status];
  return key ? t(key) : status || "—";
};

async function loadList() {
  if (isSuperadmin.value && !companyId.value) {
    suppliers.value = [];
    loadError.value = "";
    return;
  }
  try {
    loading.value = true;
    loadError.value = "";
    const response = await api.getSuppliers(companyParams());
    suppliers.value = response.success ? response.suppliers || [] : [];
    if (!response.success) loadError.value = response.error || t("supplierLoadFailed");
  } catch (error) {
    suppliers.value = [];
    loadError.value = error?.response?.data?.error || t("supplierLoadFailed");
  } finally {
    loading.value = false;
  }
}

function fillForm(row) {
  form.value = {
    name: row?.name || "",
    description: row?.description || "",
    sales_name: row?.sales_name || "",
    sales_phone: row?.sales_phone || "",
    sales_email: row?.sales_email || "",
    finance_name: row?.finance_name || "",
    finance_phone: row?.finance_phone || "",
    finance_email: row?.finance_email || "",
  };
}

async function loadOne() {
  try {
    loading.value = true;
    loadError.value = "";
    const response = await api.getSupplier(route.params.id);
    if (!response.success || !response.supplier) {
      supplier.value = null;
      loadError.value = response.error || t("supplierLoadFailed");
      return;
    }
    supplier.value = response.supplier;
    if (isEdit.value) fillForm(response.supplier);
  } catch (error) {
    supplier.value = null;
    loadError.value = error?.response?.data?.error || t("supplierLoadFailed");
  } finally {
    loading.value = false;
  }
}

function validEmail(value) {
  const text = String(value || "").trim();
  if (!text) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
}

async function save() {
  nameError.value = "";
  emailError.value = "";
  if (!String(form.value.name || "").trim()) {
    nameError.value = t("supplierNameRequired");
    return;
  }
  if (!validEmail(form.value.sales_email) || !validEmail(form.value.finance_email)) {
    emailError.value = t("supplierEmailInvalid");
    return;
  }
  if (isSuperadmin.value && isNew.value && !companyId.value) {
    showToast(t("selectCompanyFirst"), "error");
    return;
  }
  const payload = { ...form.value, name: form.value.name.trim() };
  if (isSuperadmin.value && isNew.value) payload.company_id = Number(companyId.value);
  try {
    saving.value = true;
    const response = isEdit.value
      ? await api.updateSupplier(route.params.id, payload)
      : await api.createSupplier(payload);
    if (!response.success) {
      showToast(response.error || t("supplierSaveFailed"), "error");
      return;
    }
    showToast(isEdit.value ? t("supplierUpdated") : t("supplierCreated"), "success");
    router.push({ name: "SupplierDetail", params: { id: response.supplier.id } });
  } catch (error) {
    showToast(error?.response?.data?.error || t("supplierSaveFailed"), "error");
  } finally {
    saving.value = false;
  }
}

async function confirmDelete() {
  if (!supplier.value) return;
  try {
    deleting.value = true;
    const response = await api.deleteSupplier(supplier.value.id);
    if (!response.success) {
      showToast(response.error || t("supplierSaveFailed"), "error");
      return;
    }
    showToast(t("supplierDeleted"), "success");
    showDelete.value = false;
    router.push({ name: "Suppliers" });
  } catch (error) {
    showToast(error?.response?.data?.error || t("supplierSaveFailed"), "error");
  } finally {
    deleting.value = false;
  }
}

function openRow(row) {
  router.push({ name: "SupplierDetail", params: { id: row.id } });
}

onMounted(async () => {
  if (isSuperadmin.value) await loadCompanies();
  if (isList.value) await loadList();
  else if (isNew.value) fillForm(null);
  else await loadOne();
});

watch(
  () => route.fullPath,
  () => {
    if (isList.value) void loadList();
    else if (isNew.value) {
      supplier.value = null;
      fillForm(null);
    } else void loadOne();
  },
);
</script>

<template>
  <AppShell>
    <div v-if="isList" class="space-y-6">
      <div class="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-neutral-900">{{ t("suppliersTitle") }}</h1>
          <p class="mt-1 text-sm text-neutral-500">{{ t("suppliersSubtitle") }}</p>
        </div>
        <Button v-if="canManage" class="h-11 gap-2" @click="router.push({ name: 'SupplierNew' })">
          <Plus class="h-4 w-4" />
          {{ t("supplierAdd") }}
        </Button>
      </div>

      <div class="space-y-3 rounded-xl border border-neutral-200 bg-white p-4">
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div v-if="isSuperadmin" class="w-full sm:w-64">
            <Select :model-value="companyId" :items="companyFilterItems" @update:model-value="(v) => { companyId = v || ''; loadList(); }">
              <SelectTrigger class="h-11"><SelectValue :placeholder="t('filterCompany')" /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem v-for="item in companyFilterItems" :key="item.value" :value="item.value">{{ item.label }}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <div class="relative min-w-0 flex-1">
            <Search class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-neutral-400" />
            <Input v-model="search" class="h-11 pl-9" :placeholder="t('supplierSearch')" />
          </div>
          <Button v-if="search" variant="ghost" class="h-11" @click="search = ''">{{ t("clearFilters") }}</Button>
        </div>
      </div>

      <Card>
        <DataSkeleton v-if="loading" variant="cards" :rows="4" />
        <div v-else-if="loadError" class="px-6 py-10 text-center" role="alert">
          <p class="text-sm text-neutral-600">{{ loadError }}</p>
          <Button class="mt-3" variant="outline" @click="loadList">{{ t("retry") }}</Button>
        </div>
        <div v-else-if="isSuperadmin && !companyId" class="px-6 py-10 text-center text-sm text-neutral-500">
          {{ t("selectCompanyFirst") }}
        </div>
        <div v-else-if="!filtered.length" class="px-6 py-10 text-center text-sm text-neutral-500">
          <Store class="mx-auto mb-2 h-8 w-8 text-neutral-300" />
          {{ search ? t("supplierFilteredEmpty") : t("supplierEmptyList") }}
          <div class="mt-3">
            <Button v-if="search" variant="outline" @click="search = ''">{{ t("clearFilters") }}</Button>
            <Button v-else-if="canManage" @click="router.push({ name: 'SupplierNew' })">{{ t("supplierAdd") }}</Button>
          </div>
        </div>
        <template v-else>
          <div class="space-y-3 p-3 md:hidden">
            <button
              v-for="row in filtered"
              :key="row.id"
              type="button"
              class="w-full rounded-xl border border-neutral-200 bg-white p-4 text-left"
              @click="openRow(row)"
            >
              <p class="font-medium text-neutral-900">{{ row.name }}</p>
              <p class="mt-1 text-sm text-neutral-500">{{ row.sales_name || "—" }} · {{ row.finance_name || "—" }}</p>
              <p class="mt-1 text-sm tabular-nums text-neutral-700">{{ row.order_count || 0 }} {{ t("supplierOrders") }}</p>
            </button>
          </div>
          <div class="hidden overflow-x-auto md:block">
            <table class="w-full text-left text-sm">
              <thead class="text-xs text-neutral-500">
                <tr class="border-b border-neutral-200">
                  <th class="px-6 py-2 font-medium">{{ t("supplierName") }}</th>
                  <th class="px-3 py-2 font-medium">{{ t("supplierSales") }}</th>
                  <th class="px-3 py-2 font-medium">{{ t("supplierFinance") }}</th>
                  <th class="px-6 py-2 text-right font-medium">{{ t("supplierOrders") }}</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in filtered"
                  :key="row.id"
                  class="cursor-pointer border-b border-neutral-100 last:border-0 hover:bg-neutral-50"
                  @click="openRow(row)"
                >
                  <td class="px-6 py-2.5 font-medium">{{ row.name }}</td>
                  <td class="px-3 py-2.5">
                    <span class="block">{{ row.sales_name || "—" }}</span>
                    <span class="block text-xs text-neutral-500">{{ row.sales_phone || row.sales_email || "" }}</span>
                  </td>
                  <td class="px-3 py-2.5">
                    <span class="block">{{ row.finance_name || "—" }}</span>
                    <span class="block text-xs text-neutral-500">{{ row.finance_phone || row.finance_email || "" }}</span>
                  </td>
                  <td class="px-6 py-2.5 text-right tabular-nums">{{ row.order_count || 0 }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </Card>
    </div>

    <div v-else-if="isForm" class="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <header class="space-y-2">
        <Button variant="ghost" size="sm" class="-ml-2 h-8 px-2.5 text-neutral-600" @click="router.push(isEdit ? { name: 'SupplierDetail', params: route.params } : { name: 'Suppliers' })">
          <ArrowLeft class="h-4 w-4" />
          {{ isEdit ? supplier?.name || t("navSuppliers") : t("navSuppliers") }}
        </Button>
        <h1 class="text-2xl font-semibold tracking-tight text-neutral-900">
          {{ isEdit ? t("supplierEdit") : t("supplierAdd") }}
        </h1>
        <p class="text-sm text-neutral-500">{{ t("suppliersSubtitle") }}</p>
      </header>

      <Card>
        <CardHeader><CardTitle>{{ t("supplierIdentity") }}</CardTitle></CardHeader>
        <CardContent class="space-y-4">
          <div v-if="isSuperadmin && isNew" class="space-y-2">
            <Label>{{ t("filterCompany") }} <span class="text-red-600">*</span></Label>
            <Select :model-value="companyId" :items="companyFilterItems" @update:model-value="(v) => (companyId = v || '')">
              <SelectTrigger class="h-11"><SelectValue :placeholder="t('filterCompany')" /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem v-for="item in companyFilterItems" :key="item.value" :value="item.value">{{ item.label }}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <div class="space-y-2">
            <Label for="supplier-name">{{ t("supplierName") }} <span class="text-red-600">*</span></Label>
            <Input id="supplier-name" v-model="form.name" class="h-11" :aria-invalid="nameError ? 'true' : undefined" />
            <p v-if="nameError" class="text-sm text-red-600">{{ nameError }}</p>
          </div>
          <div class="space-y-2">
            <Label for="supplier-description">{{ t("supplierDescription") }}</Label>
            <textarea id="supplier-description" v-model="form.description" rows="3" class="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-base outline-none focus:ring-2 focus:ring-neutral-400" />
          </div>
        </CardContent>
      </Card>

      <div class="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>{{ t("supplierSales") }}</CardTitle></CardHeader>
          <CardContent class="space-y-4">
            <div class="space-y-2">
              <Label for="sales-name">{{ t("name") }}</Label>
              <Input id="sales-name" v-model="form.sales_name" class="h-11" />
            </div>
            <div class="space-y-2">
              <Label for="sales-phone">{{ t("supplierPhone") }}</Label>
              <Input id="sales-phone" v-model="form.sales_phone" class="h-11" />
            </div>
            <div class="space-y-2">
              <Label for="sales-email">{{ t("email") }}</Label>
              <Input id="sales-email" v-model="form.sales_email" type="email" class="h-11" :aria-invalid="emailError ? 'true' : undefined" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>{{ t("supplierFinance") }}</CardTitle></CardHeader>
          <CardContent class="space-y-4">
            <div class="space-y-2">
              <Label for="finance-name">{{ t("name") }}</Label>
              <Input id="finance-name" v-model="form.finance_name" class="h-11" />
            </div>
            <div class="space-y-2">
              <Label for="finance-phone">{{ t("supplierPhone") }}</Label>
              <Input id="finance-phone" v-model="form.finance_phone" class="h-11" />
            </div>
            <div class="space-y-2">
              <Label for="finance-email">{{ t("email") }}</Label>
              <Input id="finance-email" v-model="form.finance_email" type="email" class="h-11" :aria-invalid="emailError ? 'true' : undefined" />
            </div>
          </CardContent>
        </Card>
      </div>
      <p v-if="emailError" class="text-sm text-red-600">{{ emailError }}</p>
      <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" class="h-11" @click="router.push(isEdit ? { name: 'SupplierDetail', params: route.params } : { name: 'Suppliers' })">{{ t("cancel") }}</Button>
        <Button class="h-11" :loading="saving" :disabled="saving" @click="save">{{ t("save") }}</Button>
      </div>
    </div>

    <div v-else class="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <header class="space-y-2">
        <Button variant="ghost" size="sm" class="-ml-2 h-8 px-2.5 text-neutral-600" @click="router.push({ name: 'Suppliers' })">
          <ArrowLeft class="h-4 w-4" />
          {{ t("navSuppliers") }}
        </Button>
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <h1 v-if="loading" class="h-8 w-56 animate-pulse rounded-md bg-neutral-200" />
            <h1 v-else class="text-2xl font-semibold tracking-tight text-neutral-900">{{ supplier?.name || "—" }}</h1>
            <p class="mt-1 text-sm text-neutral-500">
              {{ supplier?.sales_name || "—" }}
              <span aria-hidden="true"> · </span>
              {{ supplier?.finance_name || "—" }}
            </p>
          </div>
          <div v-if="supplier && canManage" class="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" class="h-8" @click="router.push({ name: 'SupplierEdit', params: { id: supplier.id } })">
              <Pencil class="h-4 w-4" />
              {{ t("supplierEdit") }}
            </Button>
            <Button variant="ghost" size="sm" class="h-8 text-red-600" @click="showDelete = true">
              <Trash2 class="h-4 w-4" />
              {{ t("delete") }}
            </Button>
          </div>
        </div>
      </header>

      <DataSkeleton v-if="loading" variant="cards" :rows="2" />
      <div v-else-if="loadError" class="rounded-xl border border-neutral-200 bg-white px-6 py-10 text-center" role="alert">
        <p class="text-sm text-neutral-600">{{ loadError }}</p>
        <Button class="mt-3" variant="outline" @click="loadOne">{{ t("retry") }}</Button>
      </div>
      <Tabs v-else-if="supplier" :model-value="detailTab" @update:model-value="setDetailTab">
        <TabsList>
          <TabsTrigger value="detail">{{ t("poTabDetail") }}</TabsTrigger>
          <TabsTrigger value="purchases">
            {{ t("supplierPurchases") }}
            <span class="rounded-full bg-neutral-200/80 px-1.5 text-[10px] font-semibold tabular-nums text-neutral-700">{{ supplier.purchases?.length || 0 }}</span>
          </TabsTrigger>
          <TabsTrigger value="goods">
            {{ t("supplierGoods") }}
            <span class="rounded-full bg-neutral-200/80 px-1.5 text-[10px] font-semibold tabular-nums text-neutral-700">{{ supplier.goods?.length || 0 }}</span>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="detail" class="mt-3 grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>{{ t("supplierSales") }}</CardTitle></CardHeader>
            <CardContent>
              <FactGrid>
                <Fact :label="t('name')">{{ supplier.sales_name || "—" }}</Fact>
                <Fact :label="t('supplierPhone')">{{ supplier.sales_phone || "—" }}</Fact>
                <Fact :label="t('email')" wide>{{ supplier.sales_email || "—" }}</Fact>
              </FactGrid>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>{{ t("supplierFinance") }}</CardTitle></CardHeader>
            <CardContent>
              <FactGrid>
                <Fact :label="t('name')">{{ supplier.finance_name || "—" }}</Fact>
                <Fact :label="t('supplierPhone')">{{ supplier.finance_phone || "—" }}</Fact>
                <Fact :label="t('email')" wide>{{ supplier.finance_email || "—" }}</Fact>
              </FactGrid>
            </CardContent>
          </Card>
          <Card class="md:col-span-2">
            <CardHeader><CardTitle>{{ t("supplierDescription") }}</CardTitle></CardHeader>
            <CardContent>
              <p v-if="supplier.description" class="whitespace-pre-line text-sm text-neutral-700">{{ supplier.description }}</p>
              <p v-else class="text-sm text-neutral-400">—</p>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="purchases" class="mt-3">
          <Card>
            <CardContent class="px-0">
              <div v-if="supplier.purchases?.length" class="overflow-x-auto">
                <table class="w-full min-w-[36rem] text-left text-sm">
                  <thead class="text-xs text-neutral-500">
                    <tr class="border-b border-neutral-200">
                      <th class="px-6 py-2 font-medium">{{ t("poCode") }}</th>
                      <th class="px-3 py-2 font-medium">{{ t("requestDate") }}</th>
                      <th class="px-3 py-2 font-medium">{{ t("itemName") }}</th>
                      <th class="px-3 py-2 text-right font-medium">{{ t("quantity") }}</th>
                      <th class="px-6 py-2 font-medium">{{ t("purchasingStatus") }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="(line, index) in supplier.purchases"
                      :key="`${line.order_id}-${index}`"
                      class="cursor-pointer border-b border-neutral-100 last:border-0 hover:bg-neutral-50"
                      @click="router.push({ name: 'PurchasingDetail', params: { id: line.order_id } })"
                    >
                      <td class="px-6 py-2.5 font-mono font-semibold">{{ line.po_code }}</td>
                      <td class="px-3 py-2.5 tabular-nums">{{ formatLocaleDate(line.request_date, locale) }}</td>
                      <td class="px-3 py-2.5">{{ displayLocalized(line.item_name) || "—" }}</td>
                      <td class="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">{{ line.quantity }} <span class="text-neutral-500">{{ line.unit }}</span></td>
                      <td class="px-6 py-2.5"><Badge variant="outline">{{ statusLabel(line.status) }}</Badge></td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-else class="px-6 py-10 text-center text-sm text-neutral-500">
                {{ t("supplierNoPurchases") }}
                <div class="mt-3">
                  <Button variant="outline" @click="router.push({ name: 'Purchasing' })">{{ t("requestPurchasing") }}</Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="goods" class="mt-3">
          <Card>
            <CardContent class="px-0">
              <div v-if="supplier.goods?.length" class="overflow-x-auto">
                <table class="w-full text-left text-sm">
                  <thead class="text-xs text-neutral-500">
                    <tr class="border-b border-neutral-200">
                      <th class="px-6 py-2 font-medium">{{ t("itemName") }}</th>
                      <th class="px-3 py-2 text-right font-medium">{{ t("supplierTimes") }}</th>
                      <th class="px-6 py-2 font-medium">{{ t("supplierLastDate") }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="good in supplier.goods" :key="good.item_name" class="border-b border-neutral-100 last:border-0">
                      <td class="px-6 py-2.5 font-medium">{{ displayLocalized(good.item_name) }}</td>
                      <td class="px-3 py-2.5 text-right tabular-nums">{{ good.times }}</td>
                      <td class="px-6 py-2.5 tabular-nums">{{ formatLocaleDate(good.last_date, locale) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-else class="px-6 py-10 text-center text-sm text-neutral-500">{{ t("supplierNoGoods") }}</div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        :open="showDelete"
        :title="t('supplierDeleteTitle')"
        :loading="deleting"
        @update:open="(v) => !v && (showDelete = false)"
        @confirm="confirmDelete"
        @cancel="showDelete = false"
      >
        <p class="text-sm text-neutral-600">{{ supplier?.name }}</p>
      </ConfirmDialog>
    </div>
  </AppShell>
</template>
