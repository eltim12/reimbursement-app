<script setup>
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  Eye,
  FileDown,
  ListFilter,
  MoreHorizontal,
  Package,
  Pencil,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  X,
} from "@lucide/vue";
import FormLayout from "@/components/FormLayout.vue";
import FormSection from "@/components/FormSection.vue";
import FormSummary from "@/components/FormSummary.vue";
import AppShell from "@/layouts/AppShell.vue";
import UploadImage from "@/components/UploadImage.vue";
import Badge from "@/components/ui/Badge.vue";
import Button from "@/components/ui/Button.vue";
import Card from "@/components/ui/Card.vue";
import CardContent from "@/components/ui/CardContent.vue";
import CardHeader from "@/components/ui/CardHeader.vue";
import CardTitle from "@/components/ui/CardTitle.vue";
import Fact from "@/components/ui/Fact.vue";
import FactGrid from "@/components/ui/FactGrid.vue";
import ConfirmDialog from "@/components/ui/ConfirmDialog.vue";
import Combobox from "@/components/ui/Combobox.vue";
import DataSkeleton from "@/components/ui/DataSkeleton.vue";
import DatePicker from "@/components/ui/DatePicker.vue";
import Dialog from "@/components/ui/Dialog.vue";
import DropdownMenu from "@/components/ui/DropdownMenu.vue";
import DropdownMenuContent from "@/components/ui/DropdownMenuContent.vue";
import DropdownMenuItem from "@/components/ui/DropdownMenuItem.vue";
import DropdownMenuSeparator from "@/components/ui/DropdownMenuSeparator.vue";
import DropdownMenuTrigger from "@/components/ui/DropdownMenuTrigger.vue";
import Field from "@/components/ui/Field.vue";
import FieldError from "@/components/ui/FieldError.vue";
import FieldLabel from "@/components/ui/FieldLabel.vue";
import Input from "@/components/ui/Input.vue";
import Item from "@/components/ui/Item.vue";
import ItemActions from "@/components/ui/ItemActions.vue";
import ItemContent from "@/components/ui/ItemContent.vue";
import ItemDescription from "@/components/ui/ItemDescription.vue";
import ItemGroup from "@/components/ui/ItemGroup.vue";
import ItemMedia from "@/components/ui/ItemMedia.vue";
import ItemTitle from "@/components/ui/ItemTitle.vue";
import Textarea from "@/components/ui/Textarea.vue";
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
import {
  isAlreadyBilingual,
  pickLocaleFromBilingual,
  splitBilingualSlash,
  translateBilingualZhId,
  translateToLocale,
} from "@/utils/translator";
import { exportPurchaseOrderPdf } from "@/utils/purchaseOrderPdf";
import {
  resolveWarehouseUnit,
  warehouseUnitItems,
  warehouseUnitLabel,
} from "@/utils/units";
import { cn } from "@/lib/utils";
import { formatLocaleDate, formatLocaleDateTime } from "@/utils/formatters";

const { t, locale } = useI18n();
const { showToast } = useToast();
const route = useRoute();
const router = useRouter();
const isDetailPage = computed(() => route.name === "PurchasingDetail");
const isNewPage = computed(() => route.name === "PurchasingNew");
const isEditPage = computed(() => route.name === "PurchasingEdit");
const isFormPage = computed(() => isNewPage.value || isEditPage.value);
const detailTab = computed(() => {
  const value = String(route.query.tab || "detail");
  return ["detail", "logistics", "gudang"].includes(value) ? value : "detail";
});
function setDetailTab(value) {
  const query = { ...route.query };
  if (!value || value === "detail") delete query.tab;
  else query.tab = value;
  router.replace({ name: "PurchasingDetail", params: route.params, query });
}
const gudangLineCount = computed(() =>
  linkedIncomingDocs.value.reduce((sum, doc) => sum + (doc.items?.length || 0), 0),
);
const { companyFilterItems, loadCompanies } = useCompanies();

const currentUser = computed(() => {
  try {
    return JSON.parse(localStorage.getItem("user") || "{}");
  } catch {
    return {};
  }
});

const isSuperadmin = computed(() => currentUser.value.role === "superadmin");
const isStakeholder = computed(
  () => currentUser.value.role === "stakeholder",
);
const isRequestor = computed(() => currentUser.value.role === "requestor");
const isManagement = computed(() => currentUser.value.role === "management");
const canDecidePurchase = computed(
  () =>
    isSuperadmin.value ||
    currentUser.value.role === "admin" ||
    currentUser.value.role === "management",
);
const canFullEdit = computed(() => {
  const u = currentUser.value;
  if (u.role === "stakeholder" || u.role === "requestor") return false;
  if (u.role === "superadmin") return true;
  if (
    u.role === "finance" ||
    u.role === "management" ||
    u.role === "admin"
  ) {
    return true;
  }
  return !!u.purchasing_editor;
});
const canCreatePurchasing = computed(() => !isStakeholder.value);

const loading = ref(false);
const saving = ref(false);
const deleting = ref(false);
const orders = ref([]);
const colleagues = ref([]);
const colleaguesLoading = ref(false);
const companyFilter = ref("");

/** Stable Combobox value for a platform user / self row. */
function colleagueValue(u) {
  if (!u) return "";
  if (u.isSelf) return `self:${u.email || u.id}`;
  if (u.email) return String(u.email).toLowerCase();
  if (u.employeeCode) return `code:${u.employeeCode}`;
  return String(u.id);
}

function colleagueLabel(u) {
  const name = u.name || u.email || u.employeeCode || "—";
  const bits = [u.employeeCode, u.email, u.departmentName].filter(Boolean);
  if (u.isSelf) {
    return `${name} (${t("requestorMyself")})`;
  }
  return bits.length ? `${name} · ${bits.join(" · ")}` : name;
}

const filters = ref({
  search: "",
  category: "",
  urgency: "",
  status: "",
  requestorId: "",
  dateFrom: "",
  dateTo: "",
});

const sortKey = ref("request_date");
const sortDir = ref("desc");
const LIST_STATE_KEY = "whtb.purchasingListState";
const listView = ref("all");
const reviewCount = ref(0);
const pendingListScroll = ref(null);
const decisionResult = ref(null);

const editingPoCode = ref("");
const linkedIncomingDocs = ref([]);
const linkedIncomingLoading = ref(false);
const linkedIncomingError = ref("");
const linkedIncomingBlobUrls = ref([]);
const showDetailModal = ref(false);
const showDeleteModal = ref(false);
const showFilterModal = ref(false);
const editingId = ref(null);
const editingCategory = ref("");
const detailItem = ref(null);
const pendingDelete = ref(null);
const formMode = ref("create");
const translating = ref(false);
const fieldErrors = ref({});

function emptyItem() {
  return {
    id: null,
    item_name: "",
    quantity: 1,
    unit: "pcs",
    note: "",
    pictureFile: null,
    existingPicture: [],
    picture: null,
    stock_sku: "",
    catalog_status: "",
    proposal_id: "",
    proposal: null,
    supplier: "",
  };
}

function emptyForm() {
  return {
    category: "",
    requestor_id: "",
    urgency: "medium",
    status: "pending",
    note: "",
    quotation_no: "",
    items: [],
    received_note: "",
    receivedProofFile: null,
  };
}

function cloneItem(item) {
  return {
    ...item,
    existingPicture: Array.isArray(item.existingPicture)
      ? [...item.existingPicture]
      : [],
  };
}

const form = ref(emptyForm());
const existingReceivedProof = ref([]);
const itemDialogOpen = ref(false);
const itemDialogIndex = ref(null);
const itemDraft = ref(emptyItem());
const itemDialogErrors = ref({});
const supplierMode = ref("all");
const sharedSupplier = ref("");
const supplierItems = ref([]);
const suppliersLoading = ref(false);

function supplierParams() {
  const params = {};
  if (isSuperadmin.value && companyFilter.value) {
    params.companyId = companyFilter.value;
  }
  return params;
}

async function loadSupplierSuggestions(search = "") {
  try {
    suppliersLoading.value = true;
    const response = await api.getSupplierSuggestions({
      ...supplierParams(),
      search,
    });
    supplierItems.value = (response.suppliers || []).map((row) => ({
      value: row.name,
      label: row.name,
      description: row.kind === "history" ? t("supplierFromHistory") : t("supplierSaved"),
    }));
  } catch {
    supplierItems.value = [];
  } finally {
    suppliersLoading.value = false;
  }
}

function namesOnForm() {
  return form.value.items
    .map((item) => String(item.supplier || "").trim())
    .filter(Boolean);
}

function setSupplierMode(mode) {
  supplierMode.value = mode === "item" ? "item" : "all";
  if (supplierMode.value !== "all") return;
  const unique = [...new Set(namesOnForm())];
  sharedSupplier.value = unique.length === 1 ? unique[0] : "";
}

function applySharedSupplier(name) {
  sharedSupplier.value = name || "";
  for (const item of form.value.items) item.supplier = sharedSupplier.value;
}

const activeFilterCount = computed(() => {
  let n = 0;
  if (filters.value.category) n += 1;
  if (filters.value.urgency) n += 1;
  if (filters.value.status) n += 1;
  if (filters.value.requestorId) n += 1;
  if (filters.value.dateFrom) n += 1;
  if (filters.value.dateTo) n += 1;
  if (isSuperadmin.value && companyFilter.value) n += 1;
  return n;
});

const listFiltersActive = computed(
  () => activeFilterCount.value > 0 || Boolean(filters.value.search.trim()),
);

const categoryItems = computed(() => [
  { value: "office", label: t("purchasingCatOffice") },
  { value: "production", label: t("purchasingCatProduction") },
]);

const warehouseUnits = ref([]);
const unitLoadFailed = ref(false);
const unitItems = computed(() => warehouseUnitItems(warehouseUnits.value, locale.value));

const urgencyItems = computed(() => [
  { value: "low", label: t("urgencyLow") },
  { value: "medium", label: t("urgencyMedium") },
  { value: "high", label: t("urgencyHigh") },
]);

const supplierModeItems = computed(() => [
  { value: "all", label: t("supplierScopeAll") },
  { value: "item", label: t("supplierScopeItem") },
]);

const statusItems = computed(() => [
  { value: "pending", label: t("statusPending") },
  { value: "approved", label: t("statusApproved") },
  { value: "ordered", label: t("statusOrdered") },
  { value: "received", label: t("statusReceived") },
  { value: "rejected", label: t("statusRejected") },
  { value: "partial", label: t("statusPartial") },
]);

const itemStatusItems = computed(() =>
  statusItems.value.filter((i) => i.value !== "partial"),
);

const filterCategoryItems = computed(() => [
  { value: "", label: t("filterAll") },
  ...categoryItems.value,
]);
const filterUrgencyItems = computed(() => [
  { value: "", label: t("filterAll") },
  ...urgencyItems.value,
]);
const filterStatusItems = computed(() => [
  { value: "", label: t("filterAll") },
  ...statusItems.value,
]);

const colleagueItems = computed(() => {
  const seen = new Set([""]);
  const items = [{ value: "", label: t("requestorMyself") }];
  for (const u of colleagues.value) {
    const value = colleagueValue(u);
    if (seen.has(value)) continue;
    seen.add(value);
    items.push({ value, label: colleagueLabel(u) });
  }
  return items;
});

const filterRequestorItems = computed(() => {
  const map = new Map();
  for (const row of orders.value) {
    if (!map.has(row.requestor_id)) {
      map.set(row.requestor_id, {
        value: String(row.requestor_id),
        label:
          row.requestor_name ||
          row.requestor_email ||
          `#${row.requestor_id}`,
      });
    }
  }
  return [
    { value: "", label: t("filterAllRequestors") },
    ...Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label)),
  ];
});

const getImageUrl = (path) => {
  if (!path) return null;
  const baseUrl = import.meta.env.VITE_API_BASE_URL
    ? import.meta.env.VITE_API_BASE_URL.replace(/\/api\/?$/, "")
    : "";
  if (typeof path === "object" && path?.url) {
    const url = path.url;
    if (url.startsWith("http")) return url;
    return `${baseUrl}${url.startsWith("/") ? url : `/${url}`}`;
  }
  if (typeof path === "string") {
    if (path.startsWith("http") || path.startsWith("data:")) return path;
    return `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  }
  return null;
};

const previewImageUrl = ref(null);

const openImagePreview = (path) => {
  const url = getImageUrl(path);
  if (url) previewImageUrl.value = url;
};

const labelCategory = (v) =>
  categoryItems.value.find((i) => i.value === v)?.label || v;
const labelUnit = (v) => warehouseUnitLabel(v, warehouseUnits.value, locale.value) || v || "";
const selectedUnit = (v) => resolveWarehouseUnit(v, warehouseUnits.value)?.id || v || "";
const labelUrgency = (v) =>
  urgencyItems.value.find((i) => i.value === v)?.label || v;

const categoryReady = computed(() =>
  ["office", "production"].includes(form.value.category),
);
const itemsReady = computed(
  () =>
    form.value.items.length > 0 &&
    form.value.items.every(
      (item) =>
        String(item.item_name || "").trim() &&
        Number(item.quantity) > 0 &&
        item.unit,
    ),
);
const createChecklist = computed(() => {
  const rows = [
    { label: t("purchasingCategoryTop"), done: categoryReady.value },
  ];
  if (isSuperadmin.value && isNewPage.value) {
    rows.push({
      label: t("filterCompany"),
      done: Boolean(companyFilter.value),
    });
  }
  rows.push({
    label: t("items"),
    done: itemsReady.value,
    detail: String(form.value.items.length),
  });
  rows.push({
    label: t("quotationNo"),
    done: Boolean(String(form.value.quotation_no || "").trim()),
    optional: true,
  });
  rows.push({
    label: t("poNote"),
    done: Boolean(String(form.value.note || "").trim()),
    optional: true,
  });
  const supplierDone =
    supplierMode.value === "all"
      ? Boolean(String(sharedSupplier.value || "").trim())
      : form.value.items.some((item) => String(item.supplier || "").trim());
  rows.push({ label: t("supplier"), done: supplierDone, optional: true });
  const photoDone = form.value.items.some(
    (item) => item.pictureFile || item.picture || item.existingPicture?.length,
  );
  rows.push({
    label: t("purchasingPicture"),
    done: photoDone,
    optional: true,
  });
  return rows;
});
const summaryRows = computed(() => [
  {
    label: t("purchasingCategory"),
    value: categoryReady.value ? labelCategory(form.value.category) : "",
    empty: !categoryReady.value,
  },
  {
    label: t("urgency"),
    value: labelUrgency(form.value.urgency),
    empty: !form.value.urgency,
  },
  {
    label: t("items"),
    value: String(form.value.items.length),
    empty: false,
  },
  {
    label: t("supplier"),
    value:
      supplierMode.value === "item"
        ? t("supplierScopeItem")
        : String(sharedSupplier.value || "").trim(),
    empty:
      supplierMode.value !== "item" &&
      !String(sharedSupplier.value || "").trim(),
  },
]);
const labelStatus = (v) =>
  statusItems.value.find((i) => i.value === v)?.label || v;

const formatQtyUnit = (item) =>
  `${item.quantity} ${labelUnit(item.unit)}`;

const detailPartyLine = (order) => {
  const parts = [];
  if (order?.requestor_name) parts.push(order.requestor_name);
  if (order?.request_date) parts.push(formatLocaleDateTime(order.request_date, locale.value));
  return parts.join(" · ");
};

const detailSuppliers = (order) => {
  const names = [];
  for (const item of order?.items || []) {
    const name = String(item.supplier || "").trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
};

/** Show ID or ZH line from stored bilingual text based on UI language. */
const displayLocalized = (text) => {
  if (!text || !String(text).trim()) return "";
  const picked = pickLocaleFromBilingual(text, locale.value);
  if (picked) return picked;
  // Last resort: for ID UI never prefer the first line if it looks Chinese.
  const lines = String(text)
    .trim()
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (locale.value !== "zh" && lines.length >= 2) {
    return lines[lines.length - 1];
  }
  return lines[0] || String(text);
};

/** Cached locale-aware catatan PO labels (handles Chinese-only legacy notes). */
const noteLabelByKey = ref({});

const orderNoteLabel = (row) => {
  if (!row?.note) return "—";
  const key = `${row.id}:${locale.value}`;
  const cached = noteLabelByKey.value[key];
  if (cached != null && cached !== "") return cached;
  if (cached === "") return "—";
  return displayLocalized(row.note) || "—";
};

const hydrateOrderNoteLabels = async (rows) => {
  const loc = locale.value;
  const next = { ...noteLabelByKey.value };
  await Promise.all(
    (rows || []).map(async (row) => {
      const key = `${row.id}:${loc}`;
      const note = String(row.note || "").trim();
      if (!note) {
        next[key] = "";
        return;
      }
      if (isAlreadyBilingual(note) || splitBilingualSlash(note)) {
        next[key] = displayLocalized(note);
        return;
      }
      try {
        next[key] = await translateToLocale(note, loc);
        // Persist bilingual so future list loads don't need network translate.
        const bilingual = await translateBilingualZhId(note);
        if (bilingual && bilingual !== note) {
          row.note = bilingual;
          next[key] = displayLocalized(bilingual);
          if (canEditRow(row)) {
            api.updatePurchasing(row.id, { note: bilingual }).catch(() => {});
          }
        }
      } catch {
        next[key] = displayLocalized(note);
      }
    }),
  );
  noteLabelByKey.value = next;
};

const itemCountLabel = (n) => t("itemCount").replace("{n}", String(n ?? 0));

const itemsPreview = (order) => {
  const items = order.items || [];
  if (!items.length) return "—";
  const names = items.slice(0, 2).map((i) => displayLocalized(i.item_name));
  const more = items.length > 2 ? ` +${items.length - 2}` : "";
  return `${names.join(" · ")}${more}`;
};

const requestDateOnly = (value) => {
  const raw = String(value || "");
  const day = raw.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return formatLocaleDate(day, locale.value);
  return formatLocaleDate(value, locale.value);
};

const urgencyBadgeClass = (urgency) => {
  switch (urgency) {
    case "high":
      return "border-transparent bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300";
    case "medium":
      return "border-transparent bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300";
    case "low":
      return "border-transparent bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300";
    default:
      return "border-transparent bg-neutral-100 text-neutral-700";
  }
};

const statusBadgeClass = (status) => {
  switch (status) {
    case "pending":
      return "border-transparent bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300";
    case "approved":
      return "border-transparent bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300";
    case "ordered":
      return "border-transparent bg-purple-50 text-purple-700 dark:bg-purple-950 dark:text-purple-300";
    case "received":
      return "border-transparent bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300";
    case "rejected":
      return "border-transparent bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300";
    case "partial":
      return "border-transparent bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300";
    default:
      return "border-transparent bg-neutral-100 text-neutral-700";
  }
};

const savingDetailStatus = ref(false);
const detailStatus = ref("pending");
const detailStatusScope = ref("order"); // order | items
const detailReceivedNote = ref("");
const detailReceivedProofFile = ref(null);
const detailExistingReceivedProof = ref([]);
const detailItemStatuses = ref([]);
const showStatusModal = ref(false);

const canEditRow = (row) => {
  if (isStakeholder.value) return false;
  if (!row) return false;
  if (row.status === "received" && !isManagement.value) return false;
  if (canFullEdit.value) return true;
  return (
    (row.requestor_id === currentUser.value.id ||
      row.created_by_id === currentUser.value.id) &&
    row.status === "pending"
  );
};

const canManageStatus = computed(() => canFullEdit.value);
const canCommercial = ref(false);
const placeSupplier = ref("");
const placeDestination = ref("WHTB");
const placingOrder = ref(false);

const orderStatusChoices = computed(() => {
  const linked = (detailItem.value?.items || []).some(
    (item) => Number(item.workflow_linked) === 1 && item.fulfillment_type !== "service",
  );
  const base = linked && !isManagement.value
    ? itemStatusItems.value.filter((item) => item.value !== "received")
    : itemStatusItems.value;
  return statusChoicesFor(base, detailStatus.value);
});

const choicesForItem = (row) => {
  const base =
    Number(row?.workflow_linked) === 1 &&
    row?.fulfillment_type !== "service" &&
    !isManagement.value
      ? itemStatusItems.value.filter((item) => item.value !== "received")
      : itemStatusItems.value;
  return statusChoicesFor(base, row?.status);
};

const DECISION_STATUSES = new Set(["approved", "rejected"]);

function statusChoicesFor(items, current) {
  if (isManagement.value) return items;
  return items.filter(
    (item) => !DECISION_STATUSES.has(item.value) || item.value === current,
  );
}

function canReviewRow(row) {
  if (row?.canReview === true || row?.canReview === 1) return true;
  if (row?.canReview === false || row?.canReview === 0) return false;
  return canDecidePurchase.value && row?.status === "pending";
}

const canUpdateOperationalStatus = computed(() => {
  const status = detailItem.value?.status;
  if (!canManageStatus.value || !status) return false;
  if (isManagement.value) return true;
  return status !== "pending" && status !== "received";
});

const showDecisionBar = computed(
  () =>
    isDetailPage.value &&
    detailTab.value === "detail" &&
    !!detailItem.value &&
    canReviewRow(detailItem.value) &&
    !decideOpen.value &&
    !previewImageUrl.value &&
    !showStatusModal.value &&
    !showDeleteModal.value,
);

const detailItems = computed(() => detailItem.value?.items || []);
const itemKindCountLabel = computed(() =>
  t("itemKindCount").replace(
    "{n}",
    String(detailItems.value.length || detailItem.value?.item_count || 0),
  ),
);
const showItemStatusColumn = computed(() => {
  const items = detailItems.value;
  if (!items.length) return false;
  const statuses = items.map((item) => item.status || "pending");
  return new Set(statuses).size > 1 || statuses.some((status) => status !== detailItem.value?.status);
});
const showItemSupplierColumn = computed(() => {
  const suppliers = detailItems.value.map((item) => String(item.supplier || "").trim());
  const filled = suppliers.filter(Boolean);
  if (!filled.length) return false;
  return new Set(filled).size > 1 || filled.length !== suppliers.length;
});
const uniformSupplier = computed(() => {
  if (showItemSupplierColumn.value) return "";
  const filled = [
    ...new Set(detailItems.value.map((item) => String(item.supplier || "").trim()).filter(Boolean)),
  ];
  return filled.length === 1 ? filled[0] : "";
});
const detailCategoryLabel = computed(() => {
  const category = detailItem.value?.category;
  if (!category) return "";
  return category === "mixed" ? t("purchasingCatMixed") : labelCategory(category);
});

function listScrollEl() {
  return document.querySelector("main");
}

function rememberListState() {
  const main = listScrollEl();
  sessionStorage.setItem(
    LIST_STATE_KEY,
    JSON.stringify({
      pendingRestore: true,
      view: listView.value,
      filters: { ...filters.value },
      companyFilter: companyFilter.value,
      sortKey: sortKey.value,
      sortDir: sortDir.value,
      scrollTop: main?.scrollTop || 0,
    }),
  );
}

function restoreListState() {
  try {
    const raw = sessionStorage.getItem(LIST_STATE_KEY);
    if (!raw) return false;
    const state = JSON.parse(raw);
    if (!state?.pendingRestore) return false;
    if (state.view === "review" || state.view === "all") listView.value = state.view;
    if (state.filters && typeof state.filters === "object") {
      filters.value = { ...filters.value, ...state.filters };
    }
    if (typeof state.companyFilter === "string") companyFilter.value = state.companyFilter;
    if (state.sortKey) sortKey.value = state.sortKey;
    if (state.sortDir === "asc" || state.sortDir === "desc") sortDir.value = state.sortDir;
    pendingListScroll.value = Number(state.scrollTop) || 0;
    sessionStorage.setItem(
      LIST_STATE_KEY,
      JSON.stringify({ ...state, pendingRestore: false }),
    );
    return true;
  } catch {
    return false;
  }
}

async function restoreListScroll() {
  if (pendingListScroll.value == null) return;
  await nextTick();
  const main = listScrollEl();
  if (main) main.scrollTop = pendingListScroll.value;
  pendingListScroll.value = null;
}

async function setListView(value) {
  listView.value = value === "review" ? "review" : "all";
  if (listView.value === "review") filters.value.status = "";
  await load();
}

const workflowLabel = (value) => {
  const keys = {
    ordered: "statusOrdered",
    partial: "deliveryPartial",
    received: "statusReceived",
    pending: "stockPending",
    posted: "stockPosted",
    needs_attention: "stockAttention",
    not_applicable: "stockNA",
    waiting_invoice: "invoiceWaiting",
    waiting_match: "invoiceMatch",
    variance: "invoiceVariance",
    matched: "invoiceMatched",
    approved: "statusApproved",
  };
  return keys[value] ? t(keys[value]) : value || "—";
};

const invoiceItemChoices = computed(() =>
  (detailItem.value?.items || []).map((item) => ({
    value: String(item.id),
    label: displayLocalized(item.item_name),
  })),
);

const invoiceDraft = ref({
  number: "",
  date: "",
  total: "",
  itemId: "",
  quantity: "",
  unitPrice: "",
  file: null,
});
const savingInvoice = ref(false);
const matchingInvoiceId = ref(null);
const varianceReason = ref("");

const saveInvoice = async () => {
  if (!detailItem.value || !canCommercial.value) return;
  savingInvoice.value = true;
  try {
    const line = (detailItem.value.items || []).find(
      (item) => String(item.id) === String(invoiceDraft.value.itemId),
    );
    let attachmentPath = null;
    if (invoiceDraft.value.file instanceof File) {
      const uploaded = await api.uploadPurchaseInvoice(invoiceDraft.value.file);
      if (!uploaded.success) throw new Error("upload failed");
      attachmentPath = uploaded.attachmentPath;
    }
    const response = await api.createPurchaseInvoice(detailItem.value.id, {
      supplier: placeSupplier.value || line?.supplier || detailItem.value.items?.[0]?.supplier,
      invoiceNumber: invoiceDraft.value.number,
      invoiceDate: invoiceDraft.value.date || null,
      total: invoiceDraft.value.total === "" ? null : Number(invoiceDraft.value.total),
      currency: "IDR",
      attachmentPath,
      lines: line
        ? [
            {
              itemId: line.id,
              quantity: Number(invoiceDraft.value.quantity),
              unit: line.unit,
              unitPrice:
                invoiceDraft.value.unitPrice === "" ? null : Number(invoiceDraft.value.unitPrice),
            },
          ]
        : [],
    });
    if (response.success) {
      detailItem.value = response.order;
      invoiceDraft.value = { number: "", date: "", total: "", itemId: "", quantity: "", unitPrice: "", file: null };
      showToast(t("saveInvoice"), "success");
    }
  } catch (error) {
    showToast(error.response?.data?.error || t("failedToLoadPurchasing"), "error");
  } finally {
    savingInvoice.value = false;
  }
};

const matchInvoice = async (invoiceId, acceptVariance) => {
  if (!detailItem.value) return;
  matchingInvoiceId.value = invoiceId;
  try {
    const response = await api.matchPurchaseInvoice(invoiceId, {
      acceptVariance,
      reason: varianceReason.value,
    });
    if (response.success) {
      detailItem.value = response.order;
      varianceReason.value = "";
      showToast(t("matchInvoice"), "success");
    }
  } catch (error) {
    const variance = error.response?.data?.variance;
    showToast(
      variance?.message || error.response?.data?.error || t("invoiceVariance"),
      "error",
    );
  } finally {
    matchingInvoiceId.value = null;
  }
};

const placeLinkedOrder = async () => {
  if (!detailItem.value) return;
  const lines = (detailItem.value.items || [])
    .filter((item) => item.status === "approved")
    .map((item) => ({
      id: item.id,
      orderedQty: Number(item.quantity),
      fulfillment: item.fulfillment_type || "inventory",
      sku: item.stock_sku || undefined,
      unit: item.unit,
    }));
  if (!lines.length) return;
  placingOrder.value = true;
  try {
    const response = await api.placePurchaseOrder(detailItem.value.id, {
      supplier: placeSupplier.value,
      destination: placeDestination.value,
      lines,
    });
    if (response.success) {
      detailItem.value = response.order;
      showToast(t("placeOrder"), "success");
      if (!isDetailPage.value) await load();
    }
  } catch (error) {
    showToast(error.response?.data?.error || t("failedToLoadPurchasing"), "error");
  } finally {
    placingOrder.value = false;
  }
};

const sortedRows = computed(() => {
  const rows = [...orders.value];
  const key = sortKey.value;
  const dir = sortDir.value === "asc" ? 1 : -1;
  rows.sort((a, b) => {
    let av = a[key];
    let bv = b[key];
    if (key === "item_count") {
      av = Number(a.item_count) || (a.items || []).length || 0;
      bv = Number(b.item_count) || (b.items || []).length || 0;
      return (av - bv) * dir;
    }
    if (key === "requestor_name") {
      av = (a.requestor_name || "").toLowerCase();
      bv = (b.requestor_name || "").toLowerCase();
    } else {
      av = av == null ? "" : String(av).toLowerCase();
      bv = bv == null ? "" : String(bv).toLowerCase();
    }
    if (av < bv) return -1 * dir;
    if (av > bv) return 1 * dir;
    return 0;
  });
  return rows;
});

const toggleSort = (key) => {
  if (sortKey.value === key) {
    sortDir.value = sortDir.value === "asc" ? "desc" : "asc";
  } else {
    sortKey.value = key;
    sortDir.value = key === "request_date" ? "desc" : "asc";
  }
};

const sortIcon = (key) => {
  if (sortKey.value !== key) return ArrowUpDown;
  return sortDir.value === "asc" ? ArrowUp : ArrowDown;
};

const syncUserFlags = async () => {
  try {
    const response = await api.getProfile();
    if (response.success) {
      const stored = JSON.parse(localStorage.getItem("user") || "{}");
      localStorage.setItem(
        "user",
        JSON.stringify({
          ...stored,
          ...response.user,
        }),
      );
    }
  } catch {
    /* ignore */
  }
};

const loadColleagues = async (search = "") => {
  try {
    colleaguesLoading.value = true;
    const params = {};
    if (isSuperadmin.value && companyFilter.value) {
      params.companyId = companyFilter.value;
    }
    if (search) params.search = search;
    const response = await api.getPurchasingColleagues(params);
    if (response.success) {
      const next = response.colleagues || [];
      // Keep the currently selected pemohon visible while searching.
      const selectedKey = form.value.requestor_id;
      if (selectedKey) {
        const stillThere = next.some((u) => colleagueValue(u) === selectedKey);
        if (!stillThere) {
          const prev = colleagues.value.find(
            (u) => colleagueValue(u) === selectedKey,
          );
          if (prev) next.unshift(prev);
        }
      }
      colleagues.value = next;
    }
  } catch {
    colleagues.value = [];
  } finally {
    colleaguesLoading.value = false;
  }
};

/** Warehouse items for the barang detail picker (photo, unit, spec, stock vs minimum). */
const stockOptions = ref([]);
const stockLoading = ref(false);
const stockAvailable = ref(true);
const stockCache = ref({});
const stockPhotoBusy = ref(false);

const bilingualPair = (idText, zhText) => {
  const a = String(idText || "").trim();
  const b = String(zhText || "").trim();
  if (a && b && a.toLowerCase() !== b.toLowerCase()) return `${a} / ${b}`;
  return a || b;
};

/** Keep the warehouse's own Indonesian and Chinese names, Chinese line first. */
const warehouseBilingualName = (idText, zhText) => {
  const id = String(idText || "").trim();
  const zh = String(zhText || "").trim();
  if (id && zh && id.toLowerCase() !== zh.toLowerCase()) return `${zh}\n${id}`;
  return id || zh;
};

const draftNameInLocale = computed(() => {
  const name = itemDraft.value.item_name;
  return pickLocaleFromBilingual(name, locale.value) || name;
});

const stockName = (s) =>
  locale.value === "zh" ? s.name_zh || s.name_id : s.name_id;

const catalogPhotoUrl = (path) => {
  if (!path) return "";
  const base = String(api.defaults?.baseURL || "").replace(/\/$/, "");
  return `${base}/purchasing/stock-items/photo?path=${encodeURIComponent(path)}`;
};

const stockComboItems = computed(() => {
  const seen = new Set();
  const list = [];
  const add = (s) => {
    if (!s || seen.has(s.sku)) return;
    seen.add(s.sku);
    list.push({
      value: s.sku,
      label: stockName(s),
      sku: s.sku,
      model: s.description || s.description_zh || "",
      unit: locale.value === "zh" ? s.unit_zh || s.unit : s.unit,
      image: s.thumb || "",
      stockText: `${t("stockOnHand")} ${s.stock} · min ${s.min_stock}`,
    });
  };
  for (const row of form.value.items) {
    if (row.stock_sku) add(stockCache.value[row.stock_sku]);
  }
  if (itemDraft.value.stock_sku) add(stockCache.value[itemDraft.value.stock_sku]);
  stockOptions.value.forEach(add);
  return list;
});

const stockFor = (item) =>
  item.stock_sku ? stockCache.value[item.stock_sku] || null : null;

const stockLevelText = (s) => {
  if (s.stock_level === "low") return t("stockLevelLow");
  if (s.stock_level === "near") return t("stockLevelNear");
  return s.min_stock > 0 ? t("stockLevelOk") : t("stockLevelNoMin");
};

const stockLevelClass = (s) =>
  s.stock_level === "low"
    ? "border-red-200 bg-red-50 text-red-800"
    : s.stock_level === "near"
      ? "border-amber-200 bg-amber-50 text-amber-900"
      : "border-emerald-200 bg-emerald-50 text-emerald-900";

const loadStockItems = async (search = "") => {
  try {
    stockLoading.value = true;
    const params = {};
    if (isSuperadmin.value && companyFilter.value) {
      params.companyId = companyFilter.value;
    }
    if (search) params.search = search;
    const response = await api.getPurchasingStockItems(params);
    if (response.success) {
      stockAvailable.value = response.available !== false;
      stockOptions.value = response.items || [];
      for (const s of stockOptions.value) {
        stockCache.value[s.sku] = s;
        if (s.photo_url && !s.thumb) {
          api
            .fetchPurchasingStockPhoto(s.photo_url)
            .then((blob) => {
              s.thumb = URL.createObjectURL(blob);
              stockCache.value[s.sku] = { ...s };
            })
            .catch(() => {});
        }
      }
    }
  } catch {
    stockAvailable.value = false;
    stockOptions.value = [];
  } finally {
    stockLoading.value = false;
  }
};

const itemNameComboValue = computed(() => {
  if (itemDraft.value.stock_sku) return itemDraft.value.stock_sku;
  const name = String(draftNameInLocale.value || "").trim();
  return name || null;
});

const replacingItem = ref(false);
const proposalMode = ref(false);
const replaceSnapshot = ref(null);
const proposalMatches = ref([]);
const linkTarget = ref(null);
const linkSku = ref("");

/** Only a catalog hit can fill the line. Typed text never becomes a new item. */
const onItemNamePick = async (value) => {
  if (!value) return;
  if (stockCache.value[value]) {
    await pickStockItem(itemDraft.value, value);
    replacingItem.value = false;
    proposalMode.value = false;
    replaceSnapshot.value = null;
  }
};

const startReplaceItem = () => {
  replaceSnapshot.value = cloneItem(itemDraft.value);
  replacingItem.value = true;
};

const cancelReplaceItem = () => {
  if (replaceSnapshot.value) itemDraft.value = cloneItem(replaceSnapshot.value);
  replacingItem.value = false;
  replaceSnapshot.value = null;
};

const startProposal = async () => {
  proposalMode.value = true;
  replacingItem.value = false;
  itemDraft.value.stock_sku = "";
  itemDraft.value.catalog_status = "proposed";
  if (!itemDraft.value.proposal) {
    itemDraft.value.proposal = {
      proposed_name: "",
      requested_unit: itemDraft.value.unit || "",
      specification: "",
      note: "",
    };
  }
  const q = String(itemDraft.value.proposal?.proposed_name || itemDraft.value.item_name || "").trim();
  if (q) {
    await loadStockItems(q);
    proposalMatches.value = stockOptions.value.slice(0, 5);
  } else {
    proposalMatches.value = [];
  }
};

const openLinkCatalog = async (item) => {
  linkTarget.value = item;
  linkSku.value = "";
  await loadStockItems(item.item_name || "");
};

const confirmLinkCatalog = async () => {
  if (!detailItem.value || !linkTarget.value || !linkSku.value) return;
  try {
    const response = await api.linkPurchaseCatalogItem(detailItem.value.id, linkTarget.value.id, linkSku.value);
    if (response.success) {
      detailItem.value = response.order;
      linkTarget.value = null;
      showToast(t("linkCatalogItem"), "success");
    }
  } catch (error) {
    showToast(error.response?.data?.error || t("failedToSavePurchasing"), "error");
  }
};

const applyProposalMatch = async (sku) => {
  await pickStockItem(itemDraft.value, sku);
  proposalMode.value = false;
  itemDraft.value.catalog_status = "linked";
  itemDraft.value.proposal = null;
};

/** Fill name, unit, spec note, supplier, and picture from the chosen warehouse item. */
const pickStockItem = async (item, sku) => {
  if (!sku) {
    item.stock_sku = "";
    return;
  }
  const found = stockCache.value[sku];
  if (!found) return;
  item.stock_sku = sku;
  item.catalog_status = "linked";
  item.proposal = null;
  item.proposal_id = "";
  item.item_name = warehouseBilingualName(found.name_id, found.name_zh);
  item.unit = resolveWarehouseUnit(found.unit, warehouseUnits.value)?.id
    || resolveWarehouseUnit(found.unit_zh, warehouseUnits.value)?.id
    || item.unit;
  const spec = bilingualPair(found.description, found.description_zh);
  if (spec) item.note = spec;
  if (found.last_supplier) item.supplier = found.last_supplier;
  if (found.photo_url) {
    stockPhotoBusy.value = true;
    try {
      const copied = await api.copyPurchasingStockPhoto(found.photo_url);
      if (!copied.success || !copied.url) throw new Error("photo");
      item.pictureFile = null;
      item.picture = copied.url;
      item.existingPicture = [{ url: getImageUrl(copied.url) }];
    } catch {
      showToast(t("stockPhotoFailed"), "error");
    } finally {
      stockPhotoBusy.value = false;
    }
  }
};

/** Load stock details for items already linked on an order being edited. */
const hydrateStockInfo = async () => {
  const skus = [
    ...new Set(form.value.items.map((i) => i.stock_sku).filter(Boolean)),
  ];
  for (const sku of skus) {
    if (stockCache.value[sku]) continue;
    await loadStockItems(sku);
  }
};

const load = async () => {
  try {
    loading.value = true;
    const params = {};
    if (isSuperadmin.value && companyFilter.value) {
      params.companyId = companyFilter.value;
    }
    if (filters.value.search.trim()) params.search = filters.value.search.trim();
    if (filters.value.category) params.category = filters.value.category;
    if (filters.value.urgency) params.urgency = filters.value.urgency;
    if (listView.value !== "review" && filters.value.status)
      params.status = filters.value.status;
    if (filters.value.requestorId)
      params.requestorId = filters.value.requestorId;
    if (filters.value.dateFrom) params.dateFrom = filters.value.dateFrom;
    if (filters.value.dateTo) params.dateTo = filters.value.dateTo;
    if (canDecidePurchase.value) params.view = listView.value;

    const response = await api.getPurchasing(params);
    if (response.success) {
      orders.value = response.orders || response.requests || [];
      canCommercial.value = !!response.canCommercial;
      reviewCount.value = Number(response.reviewCount) || 0;
      hydrateOrderNoteLabels(orders.value);
    }
  } catch (error) {
    showToast(
      error.response?.data?.error || t("failedToLoadPurchasing"),
      "error",
    );
  } finally {
    loading.value = false;
  }
};

const resetFilters = async () => {
  filters.value = {
    search: "",
    category: "",
    urgency: "",
    status: "",
    requestorId: "",
    dateFrom: "",
    dateTo: "",
  };
  if (isSuperadmin.value) companyFilter.value = "";
  showFilterModal.value = false;
  await load();
  await loadColleagues();
};

const applyFiltersFromModal = async () => {
  showFilterModal.value = false;
  await load();
};

const removeItemRow = (index) => {
  if (!isFormPage.value && form.value.items.length <= 1) return;
  form.value.items.splice(index, 1);
};

function itemThumbUrl(item) {
  if (item?.pictureFile instanceof File) {
    return URL.createObjectURL(item.pictureFile);
  }
  if (item?.existingPicture?.[0]) return getImageUrl(item.existingPicture[0]);
  if (item?.picture) return getImageUrl(item.picture);
  return null;
}

function itemListDescription(item) {
  const parts = [];
  const qty = Number(item.quantity);
  const unit = labelUnit(item.unit);
  if (qty > 0 && unit) parts.push(`${qty} ${unit}`);
  else if (qty > 0) parts.push(String(qty));
  if (String(item.supplier || "").trim()) parts.push(String(item.supplier).trim());
  if (String(item.stock_sku || "").trim()) parts.push(String(item.stock_sku).trim());
  const note = String(item.note || "").trim();
  if (note) {
    parts.push(pickLocaleFromBilingual(note, locale.value) || note);
  }
  return parts.join(" · ");
}

function openAddItemDialog() {
  itemDialogIndex.value = null;
  const row = emptyItem();
  if (supplierMode.value === "all") row.supplier = sharedSupplier.value;
  itemDraft.value = row;
  itemDialogErrors.value = {};
  itemDialogOpen.value = true;
  replacingItem.value = false;
  proposalMode.value = false;
  replaceSnapshot.value = null;
  if (!itemDraft.value.proposal) {
    itemDraft.value.proposal = { proposed_name: "", requested_unit: itemDraft.value.unit, specification: "", note: "" };
  }
  void loadStockItems();
  void loadSupplierSuggestions();
}

function openEditItemDialog(index) {
  const current = form.value.items[index];
  if (!current) return;
  itemDialogIndex.value = index;
  itemDraft.value = cloneItem(current);
  itemDialogErrors.value = {};
  itemDialogOpen.value = true;
  replacingItem.value = false;
  proposalMode.value = current.catalog_status === "proposed" || current.catalog_status === "needs_info";
  replaceSnapshot.value = null;
  if (!itemDraft.value.proposal) {
    itemDraft.value.proposal = {
      proposed_name: current.item_name || "",
      requested_unit: current.unit || "",
      specification: current.note || "",
      note: "",
    };
  }
  void loadStockItems();
  void loadSupplierSuggestions();
}

function closeItemDialog() {
  itemDialogOpen.value = false;
}

function confirmItemDialog() {
  const errors = {};
  if (proposalMode.value) {
    const proposal = itemDraft.value.proposal || {};
    if (!String(proposal.proposed_name || "").trim()) errors.name = t("proposalNameRequired");
    if (!String(proposal.requested_unit || itemDraft.value.unit || "").trim()) errors.unit = t("unitRequired");
    if (!String(proposal.specification || "").trim()) errors.spec = t("proposalSpecRequired");
    itemDraft.value.item_name = String(proposal.proposed_name || "").trim();
    itemDraft.value.unit = proposal.requested_unit || itemDraft.value.unit;
    itemDraft.value.catalog_status = "proposed";
    itemDraft.value.stock_sku = "";
  } else if (!String(itemDraft.value.stock_sku || "").trim() && itemDraft.value.catalog_status !== "legacy") {
    errors.name = t("catalogItemRequired");
  } else if (!String(itemDraft.value.item_name || "").trim()) {
    errors.name = t("itemNameRequired");
  }
  if (!Number(itemDraft.value.quantity) || Number(itemDraft.value.quantity) <= 0) {
    errors.qty = t("quantityRequired");
  }
  if (!itemDraft.value.unit) errors.unit = t("unitRequired");
  itemDialogErrors.value = errors;
  if (Object.keys(errors).length) return;

  const row = cloneItem(itemDraft.value);
  if (supplierMode.value === "all") row.supplier = sharedSupplier.value;
  if (itemDialogIndex.value == null) {
    form.value.items.push(row);
  } else {
    form.value.items.splice(itemDialogIndex.value, 1, row);
  }
  itemDialogOpen.value = false;
}

const openCreate = () => {
  router.push({ name: "PurchasingNew" });
};

async function prepareCreate() {
  formMode.value = "create";
  editingId.value = null;
  editingCategory.value = "";
  editingPoCode.value = "";
  form.value = emptyForm();
  fieldErrors.value = {};
  existingReceivedProof.value = [];
  supplierMode.value = "all";
  sharedSupplier.value = "";
  await loadColleagues();
  void loadSupplierSuggestions();
  void loadStockItems();
}

function hydrateEditForm(row) {
  editingId.value = row.id;
  editingCategory.value = row.category || "";
  editingPoCode.value = row.po_code || "";
  const isSelf = row.requestor_id === currentUser.value.id;
  let requestorKey = "";
  if (!isSelf) {
    requestorKey = row.requestor_email
      ? String(row.requestor_email).toLowerCase()
      : `local:${row.requestor_id}`;
    const known = colleagues.value.some(
      (u) => colleagueValue(u) === requestorKey,
    );
    if (!known) {
      colleagues.value = [
        {
          id: `local:${row.requestor_id}`,
          employeeCode: "",
          name: row.requestor_name || "",
          email: row.requestor_email || "",
          departmentName: null,
          isSelf: false,
        },
        ...colleagues.value,
      ];
    }
  }
  form.value = {
    category: row.category === "mixed" ? "" : row.category || "",
    requestor_id: requestorKey,
    urgency: row.urgency,
    status: row.status,
    note: row.note || "",
    quotation_no: row.quotation_no || "",
    items: (row.items || []).map((item) => ({
      id: item.id,
      item_name: item.item_name,
      quantity: item.quantity,
      unit: item.unit || "pcs",
      note: item.note || "",
      pictureFile: null,
      existingPicture: item.picture
        ? [{ url: getImageUrl(item.picture) }]
        : [],
      picture: item.picture || null,
      stock_sku: item.stock_sku || "",
      catalog_status: item.catalog_status || (item.stock_sku ? "linked" : "legacy"),
      proposal_id: item.proposal_id || "",
      proposal: item.proposal || null,
      supplier: item.supplier || "",
    })),
    received_note: row.received_note || "",
    receivedProofFile: null,
  };
  if (!form.value.items.length) form.value.items = [];
  setSupplierMode(
    new Set(namesOnForm()).size > 1 ? "item" : "all",
  );
  existingReceivedProof.value = row.received_proof_image
    ? [{ url: getImageUrl(row.received_proof_image) }]
    : [];
  void loadSupplierSuggestions();
  void loadStockItems().then(hydrateStockInfo);
}

const openEdit = (row) => {
  if (row.status === "received" && !isManagement.value) {
    openDetail(row);
    return;
  }
  router.push({ name: "PurchasingEdit", params: { id: String(row.id) } });
};

async function prepareEdit(id) {
  formMode.value = "edit";
  fieldErrors.value = {};
  editingId.value = id;
  loading.value = true;
  try {
    await loadColleagues();
    const response = await api.getPurchasingOrder(id);
    if (!response.success || !response.order) {
      throw new Error(response.error || t("failedToLoadPurchasing"));
    }
    const row = response.order;
    if (
      (row.status === "received" && !isManagement.value) ||
      (isRequestor.value && row.status !== "pending")
    ) {
      await router.replace({
        name: "PurchasingDetail",
        params: { id: String(id) },
      });
      return;
    }
    await loadColleagues(row.requestor_name || row.requestor_email || "");
    hydrateEditForm(row);
  } catch (error) {
    showToast(
      error.response?.data?.error || error.message || t("failedToLoadPurchasing"),
      "error",
    );
    await router.replace({ name: "Purchasing" });
  } finally {
    loading.value = false;
  }
}

function leaveFormPage() {
  if (isEditPage.value && editingId.value) {
    router.push({
      name: "PurchasingDetail",
      params: { id: String(editingId.value) },
    });
    return;
  }
  router.push({ name: "Purchasing" });
}

const initDetailItemStatuses = (row) => {
  detailItemStatuses.value = (row.items || []).map((item) => ({
    id: item.id,
    item_name: item.item_name,
    status: item.status || "pending",
    supplier: item.supplier || "",
    received_note: item.received_note || "",
    receivedProofFile: null,
    existingReceivedProof: item.received_proof_image
      ? [{ url: getImageUrl(item.received_proof_image) }]
      : [],
    received_proof_image: item.received_proof_image || null,
  }));
};

const applyDetailStatusToAllItems = () => {
  for (const row of detailItemStatuses.value) {
    row.status = detailStatus.value;
  }
};

const exportingPoId = ref(null);

const exportPo = async (row) => {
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
};

function revokeLinkedIncomingBlobs() {
  for (const url of linkedIncomingBlobUrls.value) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }
  linkedIncomingBlobUrls.value = [];
}

function stockSyncLabel(status) {
  switch (status) {
    case "synced":
      return t("stockStatusSynced");
    case "pending":
      return t("stockStatusPending");
    case "failed":
      return t("stockStatusFailed");
    default:
      return t("stockStatusNone");
  }
}

function stockSyncBadgeClass(status) {
  switch (status) {
    case "synced":
      return "border-transparent bg-green-50 text-green-700";
    case "pending":
      return "border-transparent bg-amber-50 text-amber-700";
    case "failed":
      return "border-transparent bg-red-50 text-red-700";
    default:
      return "border-transparent bg-neutral-100 text-neutral-600";
  }
}

function formatIncomingDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const tag = locale.value === "zh" ? "zh-CN" : "id-ID";
  return new Intl.DateTimeFormat(tag, {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

async function hydrateIncomingAttachments(orderId, docId, attachments) {
  const rows = [];
  for (const file of attachments || []) {
    const key = file?.storageKey;
    if (!key) continue;
    try {
      const blob = await api.getPurchasingIncomingFile(orderId, docId, key);
      const objectUrl = URL.createObjectURL(blob);
      linkedIncomingBlobUrls.value.push(objectUrl);
      rows.push({
        ...file,
        previewUrl: objectUrl,
        isPdf:
          file.mimeType === "application/pdf" ||
          String(file.originalFileName || "").toLowerCase().endsWith(".pdf"),
      });
    } catch {
      rows.push({
        ...file,
        previewUrl: null,
        isPdf: false,
      });
    }
  }
  return rows;
}

function receiptsForItem(item) {
  const receipts = Array.isArray(detailItem.value?.receipts)
    ? detailItem.value.receipts
    : [];
  return receipts.filter(
    (row) =>
      Number(row.item_id) === Number(item?.id) &&
      !row.exception_code &&
      String(row.document_number || row.document_id || "").trim(),
  );
}

async function loadLinkedIncoming(order) {
  revokeLinkedIncomingBlobs();
  linkedIncomingDocs.value = [];
  linkedIncomingError.value = "";
  if (!order?.id) return;

  linkedIncomingLoading.value = true;
  try {
    const response = await api.listPurchasingIncoming(order.id);
    const listed = Array.isArray(response?.documents) ? response.documents : [];
    const docs = [];
    for (const document of listed) {
      const docId = document?.id;
      if (!docId) continue;
      docs.push({
        ...document,
        deliveryNotes: await hydrateIncomingAttachments(
          order.id,
          docId,
          document.deliveryNotes,
        ),
        goodsPhotos: await hydrateIncomingAttachments(
          order.id,
          docId,
          document.goodsPhotos,
        ),
      });
    }
    linkedIncomingDocs.value = docs;
  } catch {
    linkedIncomingError.value = t("barangMasukUnavailable");
  } finally {
    linkedIncomingLoading.value = false;
  }
}

const applyDetail = (row) => {
  detailItem.value = row;
  detailStatus.value =
    row.status === "partial" ? "ordered" : row.status || "pending";
  detailStatusScope.value = row.status === "partial" ? "items" : "order";
  detailReceivedNote.value = row.received_note || "";
  detailReceivedProofFile.value = null;
  detailExistingReceivedProof.value = row.received_proof_image
    ? [{ url: getImageUrl(row.received_proof_image) }]
    : [];
  initDetailItemStatuses(row);
  void loadLinkedIncoming(row);
};

const openDetail = (row) => {
  if (!row?.id) return;
  rememberListState();
  router.push({ name: "PurchasingDetail", params: { id: row.id } });
};

const backFromDetail = () => {
  router.push({ name: "Purchasing" });
};

const loadDetailPage = async (id) => {
  if (!id) return;
  try {
    loading.value = true;
    const response = await api.getPurchasingOrder(id);
    if (response.success && response.order) {
      canCommercial.value = !!response.canCommercial;
      applyDetail(response.order);
      if (route.hash === "#items") {
        await nextTick();
        document.getElementById("items")?.scrollIntoView({ block: "start" });
      }
    }
  } catch (error) {
    showToast(
      error.response?.data?.error || t("failedToLoadPurchasing"),
      "error",
    );
  } finally {
    loading.value = false;
  }
};

const openInvoiceFile = async (invoiceId) => {
  try {
    const blob = await api.getPurchaseInvoiceFile(invoiceId);
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener");
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    showToast(t("failedToLoadPurchasing"), "error");
  }
};

watch(showDetailModal, (open) => {
  if (!open) {
    revokeLinkedIncomingBlobs();
    linkedIncomingDocs.value = [];
    linkedIncomingError.value = "";
  }
});

const startStatusEdit = () => {
  if (!detailItem.value) return;
  detailStatus.value =
    detailItem.value.status === "partial"
      ? "ordered"
      : detailItem.value.status;
  detailStatusScope.value =
    detailItem.value.status === "partial" ? "items" : "order";
  detailReceivedNote.value = detailItem.value.received_note || "";
  detailReceivedProofFile.value = null;
  detailExistingReceivedProof.value = detailItem.value.received_proof_image
    ? [{ url: getImageUrl(detailItem.value.received_proof_image) }]
    : [];
  initDetailItemStatuses(detailItem.value);
  showStatusModal.value = true;
};

const backFromStatusEdit = () => {
  showStatusModal.value = false;
};

const onStatusModalOpen = (open) => {
  showStatusModal.value = open;
};

const decideOpen = ref(false);
const decideStatus = ref("");
const decideTarget = ref(null);
const deciding = ref(false);
const decideError = ref("");
const rejectReason = ref("");
const decideTriggerEl = ref(null);
const backToListBtn = ref(null);

const decideItemLines = computed(() => detailItem.value?.items || decideTarget.value?.items || []);
const decidePendingLines = computed(() =>
  decideItemLines.value.filter((item) => (item.status || "pending") === "pending"),
);
const decideLineCount = computed(
  () =>
    decideItemLines.value.length ||
    Number(decideTarget.value?.item_count) ||
    Number(detailItem.value?.item_count) ||
    0,
);
const decideTitle = computed(() => {
  const po = decideTarget.value?.po_code || detailItem.value?.po_code || "";
  const key =
    decideStatus.value === "rejected" ? "rejectPurchaseTitlePo" : "approvePurchaseTitlePo";
  return t(key).replace("{po}", po);
});

function openDecision(status, event) {
  const target = detailItem.value;
  if (!target || !canReviewRow(target)) return;
  decideTriggerEl.value = event?.currentTarget || document.activeElement;
  decideTarget.value = target;
  decideStatus.value = status;
  decideError.value = "";
  if (status !== "rejected") rejectReason.value = "";
  decideOpen.value = true;
}

function closeDecisionDialog() {
  if (deciding.value) return;
  decideOpen.value = false;
  decideError.value = "";
  nextTick(() => decideTriggerEl.value?.focus?.());
}

async function confirmDecision() {
  if (!decideTarget.value || !canDecidePurchase.value || deciding.value) return;
  try {
    deciding.value = true;
    decideError.value = "";
    const payload = {
      statusScope: "order",
      status: decideStatus.value,
    };
    if (decideStatus.value === "rejected") {
      payload.reject_reason = rejectReason.value.trim();
    }
    const response = await api.updatePurchasing(decideTarget.value.id, payload);
    if (!response.success) throw new Error("save");
    const order = response.order || response.request || {};
    decideOpen.value = false;
    rejectReason.value = "";
    decisionResult.value = {
      status: order.status || decideStatus.value,
      decidedAt: order.status_updated_at || new Date().toISOString(),
    };
    showToast(
      decideStatus.value === "approved" ? t("purchaseApproved") : t("purchaseRejected"),
    );
    if (isDetailPage.value) await loadDetailPage(decideTarget.value.id);
    else await load();
    await nextTick();
    backToListBtn.value?.$el?.focus?.() || backToListBtn.value?.focus?.();
  } catch (error) {
    if (error.response?.status === 409) {
      showToast(t("purchaseAlreadyDecided"), "error");
      decideOpen.value = false;
      rejectReason.value = "";
      if (isDetailPage.value) await loadDetailPage(decideTarget.value.id);
      else await load();
      return;
    }
    decideError.value =
      error.response?.data?.error || t("decisionFailed");
  } finally {
    deciding.value = false;
  }
}

const saveDetailStatus = async () => {
  if (!detailItem.value || !canFullEdit.value) return;

  try {
    savingDetailStatus.value = true;
    const payload = {
      statusScope: detailStatusScope.value,
    };

    if (detailStatusScope.value === "order") {
      if (detailStatus.value === "received") {
        const hasNewProof = detailReceivedProofFile.value instanceof File;
        const hasExisting = detailExistingReceivedProof.value.length > 0;
        if (!hasNewProof && !hasExisting) {
          showToast(t("receivedProofRequired"), "error");
          return;
        }
        if (!String(detailReceivedNote.value || "").trim()) {
          showToast(t("receivedNoteRequired"), "error");
          return;
        }
      }
      payload.status = detailStatus.value;
      payload.received_note = detailReceivedNote.value.trim();
      if (detailReceivedProofFile.value instanceof File) {
        const up = await api.uploadImage(detailReceivedProofFile.value);
        if (!up.success) throw new Error("upload failed");
        payload.received_proof_image = up.url;
      } else if (detailExistingReceivedProof.value.length) {
        payload.received_proof_image =
          detailItem.value.received_proof_image || null;
      } else {
        payload.received_proof_image = null;
      }
    } else {
      const itemStatuses = [];
      for (const row of detailItemStatuses.value) {
        if (row.status === "received") {
          const hasNew = row.receivedProofFile instanceof File;
          const hasExisting = row.existingReceivedProof?.length > 0;
          if (!hasNew && !hasExisting && !row.received_proof_image) {
            showToast(t("receivedProofRequired"), "error");
            return;
          }
          if (!String(row.received_note || "").trim()) {
            showToast(t("receivedNoteRequired"), "error");
            return;
          }
        }
        let proof = row.received_proof_image || null;
        if (row.receivedProofFile instanceof File) {
          const up = await api.uploadImage(row.receivedProofFile);
          if (!up.success) throw new Error("upload failed");
          proof = up.url;
        } else if (row.existingReceivedProof?.length) {
          proof = row.received_proof_image || null;
        } else if (row.status !== "received") {
          proof = null;
        }
        itemStatuses.push({
          id: row.id,
          status: row.status,
          supplier: row.supplier,
          received_note: row.received_note,
          received_proof_image: proof,
        });
      }
      payload.itemStatuses = itemStatuses;
    }

    const response = await api.updatePurchasing(detailItem.value.id, payload);
    if (response.success) {
      detailItem.value = response.order || response.request;
      detailStatus.value =
        detailItem.value.status === "partial"
          ? "ordered"
          : detailItem.value.status;
      detailStatusScope.value =
        detailItem.value.status === "partial" ? "items" : "order";
      detailReceivedNote.value = detailItem.value.received_note || "";
      detailReceivedProofFile.value = null;
      detailExistingReceivedProof.value = detailItem.value.received_proof_image
        ? [{ url: getImageUrl(detailItem.value.received_proof_image) }]
        : [];
      initDetailItemStatuses(detailItem.value);
      showStatusModal.value = false;
      showToast(t("purchasingUpdated"), "success");
      if (isDetailPage.value) await loadDetailPage(detailItem.value.id);
      else await load();
    }
  } catch (error) {
    showToast(
      error.response?.data?.error || t("failedToSavePurchasing"),
      "error",
    );
  } finally {
    savingDetailStatus.value = false;
  }
};

const closeForm = () => {
  editingId.value = null;
  editingPoCode.value = "";
  form.value = emptyForm();
};

const askDelete = (row) => {
  pendingDelete.value = row;
  showDeleteModal.value = true;
};

const save = async () => {
  const items = form.value.items || [];
  fieldErrors.value = {};
  const mark = (key, message) => {
    if (!fieldErrors.value[key]) fieldErrors.value[key] = message;
  };
  if (!["office", "production"].includes(form.value.category)) {
    mark("category", t("purchasingCategoryRequired"));
  }
  if (
    isSuperadmin.value &&
    formMode.value === "create" &&
    !companyFilter.value
  ) {
    mark("company", t("selectCompanyFirst"));
  }
  if (!items.length) mark("items", t("atLeastOneItem"));
  for (let i = 0; i < items.length; i += 1) {
    if (!String(items[i].item_name || "").trim()) {
      mark(`item-${i}-name`, t("itemNameRequired"));
    }
    if (!Number(items[i].quantity) || Number(items[i].quantity) <= 0) {
      mark(`item-${i}-qty`, t("quantityRequired"));
    }
    if (!items[i].unit) mark(`item-${i}-unit`, t("unitRequired"));
  }
  const firstKey = Object.keys(fieldErrors.value)[0];
  if (firstKey) {
    if (!isFormPage.value) showToast(fieldErrors.value[firstKey], "error");
    await nextTick();
    const itemMatch = firstKey.match(/^item-(\d+)-(name|qty|unit)$/);
    if (isFormPage.value && itemMatch) {
      openEditItemDialog(Number(itemMatch[1]));
      return;
    }
    const root = document.querySelector(`[data-field="${firstKey}"]`);
    const focusable = root?.querySelector("input, textarea, button, [tabindex]");
    (focusable || root)?.focus?.();
    return;
  }

  try {
    saving.value = true;
    translating.value = true;

    let orderNote = String(form.value.note || "").trim();
    if (orderNote) {
      orderNote = await translateBilingualZhId(orderNote);
    }

    const payloadItems = [];
    for (const item of items) {
      let item_name = String(item.item_name || "").trim();
      let note = String(item.note || "").trim();
      const official = Boolean(item.stock_sku) || item.catalog_status === "linked";
      if (item_name && !official && item.catalog_status !== "proposed") {
        item_name = await translateBilingualZhId(item_name);
      }
      if (note) note = await translateBilingualZhId(note);

      let picture = item.picture || null;
      if (item.pictureFile instanceof File) {
        const up = await api.uploadImage(item.pictureFile);
        if (!up.success) throw new Error("upload failed");
        picture = up.url;
      } else if (item.existingPicture?.length && picture) {
        // keep existing path
      } else if (item.existingPicture?.length) {
        picture = item.picture || null;
      } else {
        picture = null;
      }

      payloadItems.push({
        id: item.id || undefined,
        item_name,
        quantity: Number(item.quantity),
        unit: resolveWarehouseUnit(item.unit, warehouseUnits.value)?.id || item.unit || "pcs",
        note,
        picture,
        stock_sku: item.stock_sku || "",
        catalog_status: item.catalog_status || "",
        proposal_id: item.proposal_id || "",
        proposal: item.proposal || null,
        supplier: String(item.supplier || "").trim(),
      });
    }
    translating.value = false;

    const payload = {
      category: form.value.category,
      urgency: form.value.urgency,
      note: orderNote,
      quotation_no: String(form.value.quotation_no || "").trim(),
      items: payloadItems,
    };

    const requestorKey = form.value.requestor_id;
    if (!requestorKey || String(requestorKey).startsWith("self:")) {
      payload.requestor_id = currentUser.value.id;
    } else if (String(requestorKey).startsWith("local:")) {
      payload.requestor_id = Number(String(requestorKey).slice(6));
    } else {
      const picked = colleagues.value.find(
        (u) => colleagueValue(u) === requestorKey,
      );
      if (picked) {
        payload.requestor_email = picked.email || undefined;
        payload.requestor_name = picked.name || undefined;
        payload.requestor_employee_code = picked.employeeCode || undefined;
        // Fallback when HR row has neither email nor code
        if (!payload.requestor_email && !payload.requestor_employee_code) {
          payload.requestor_name = picked.name || requestorKey;
          payload.requestor_employee_code = String(picked.id);
        }
      } else if (requestorKey.includes("@")) {
        payload.requestor_email = requestorKey;
      } else {
        payload.requestor_id = currentUser.value.id;
      }
    }

    if (isSuperadmin.value && companyFilter.value && formMode.value === "create") {
      payload.company_id = Number(companyFilter.value);
    }

    const response =
      formMode.value === "edit"
        ? await api.updatePurchasing(editingId.value, payload)
        : await api.createPurchasing(payload);

    if (response.success) {
      showToast(
        formMode.value === "edit"
          ? t("purchasingUpdated")
          : t("purchasingCreated"),
        "success",
      );
      if (isFormPage.value) {
        const targetId =
          formMode.value === "edit"
            ? editingId.value
            : response.order?.id || response.request?.id;
        closeForm();
        if (targetId) {
          await router.push({
            name: "PurchasingDetail",
            params: { id: String(targetId) },
          });
          return;
        }
        await router.push({ name: "Purchasing" });
        return;
      }
      closeForm();
      if (isDetailPage.value) await loadDetailPage(route.params.id);
      else await load();
    }
  } catch (error) {
    showToast(
      error.response?.data?.error || t("failedToSavePurchasing"),
      "error",
    );
  } finally {
    translating.value = false;
    saving.value = false;
  }
};

const confirmDelete = async () => {
  if (!pendingDelete.value) return;
  try {
    deleting.value = true;
    const response = await api.deletePurchasing(pendingDelete.value.id);
    if (response.success) {
      showToast(t("purchasingDeleted"), "success");
      showDeleteModal.value = false;
      showDetailModal.value = false;
      pendingDelete.value = null;
      await load();
    }
  } catch (error) {
    showToast(
      error.response?.data?.error || t("failedToDeletePurchasing"),
      "error",
    );
  } finally {
    deleting.value = false;
  }
};

watch(
  () => filters.value.search,
  () => {
    load();
  },
);

watch(locale, () => {
  hydrateOrderNoteLabels(orders.value);
});

watch(companyFilter, async () => {
  if (isSuperadmin.value) {
    await loadColleagues();
  }
});

async function loadWarehouseUnits() {
  try {
    const response = await api.getPurchasingUnits();
    warehouseUnits.value = response.success && Array.isArray(response.units) ? response.units : [];
    unitLoadFailed.value = !response.success || response.available === false || !warehouseUnits.value.length;
  } catch {
    warehouseUnits.value = [];
    unitLoadFailed.value = true;
  }
}

onMounted(async () => {
  await syncUserFlags();
  if (isSuperadmin.value) await loadCompanies();
  await loadWarehouseUnits();
  if (isNewPage.value) {
    await prepareCreate();
    return;
  }
  if (isEditPage.value) {
    await prepareEdit(route.params.id);
    return;
  }
  if (isDetailPage.value) {
    await loadDetailPage(route.params.id);
    return;
  }
  const restored = restoreListState();
  if (!restored && canDecidePurchase.value) listView.value = "review";
  await Promise.all([load(), loadColleagues()]);
  await restoreListScroll();
});

watch(
  () => route.params.id,
  (id) => {
    if (isDetailPage.value && id) {
      decisionResult.value = null;
      void loadDetailPage(id);
    }
    if (isEditPage.value && id) void prepareEdit(id);
  },
);

watch(
  () => route.name,
  async (name, previous) => {
    if (!previous || name === previous) return;
    if (name === "PurchasingNew") void prepareCreate();
    if (name === "PurchasingEdit" && route.params.id) void prepareEdit(route.params.id);
    if (name === "Purchasing") {
      restoreListState();
      await load();
      await restoreListScroll();
    }
  },
);
</script>

<template>
  <AppShell>
    <div v-if="isFormPage" class="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <header class="space-y-2">
        <Button
          variant="ghost"
          size="sm"
          class="-ml-2 h-8 px-2.5 text-neutral-600"
          @click="leaveFormPage"
        >
          <ArrowLeft class="h-4 w-4" />
          {{ t("navPurchasing") }}
        </Button>
        <div class="min-w-0">
          <h1 class="text-2xl font-semibold tracking-tight text-balance text-neutral-900">
            {{ isEditPage ? t("editPurchasing") : t("requestPurchasing") }}
          </h1>
          <p class="mt-1 text-sm text-pretty text-neutral-500">
            {{ isEditPage ? t("purchasingEditHint") : t("purchasingNewHint") }}
          </p>
        </div>
      </header>

      <p v-if="isNewPage && !canCreatePurchasing" class="text-sm text-neutral-600">
        {{ t("purchasingCreateDenied") }}
      </p>

      <div
        v-else-if="isEditPage && loading && !editingPoCode"
        class="grid gap-4"
        aria-busy="true"
      >
        <p class="sr-only" role="status">{{ t("loading") }}</p>
        <DataSkeleton variant="cards" :rows="2" />
      </div>

      <form v-else-if="isEditPage || canCreatePurchasing" novalidate @submit.prevent="save">
        <FormLayout>
          <FormSection
            :step="1"
            :title="t('purchasingStepRequest')"
            :description="t('purchasingStepRequestHint')"
            :done="categoryReady && (!isNewPage || !isSuperadmin || Boolean(companyFilter))"
          >
            <div class="grid gap-4 sm:grid-cols-2">
              <Field v-if="isSuperadmin && isNewPage" data-field="company" :invalid="Boolean(fieldErrors.company)">
                <FieldLabel>{{ t("filterCompany") }}</FieldLabel>
                <Combobox
                  :model-value="companyFilter"
                  :items="companyFilterItems"
                  :placeholder="t('filterAllCompanies')"
                  @update:model-value="
                    async (v) => {
                      companyFilter = v || '';
                      await loadColleagues();
                      void loadSupplierSuggestions();
                    }
                  "
                />
                <FieldError v-if="fieldErrors.company">{{ fieldErrors.company }}</FieldError>
              </Field>
              <Field data-field="category" :invalid="Boolean(fieldErrors.category)">
                <FieldLabel>
                  {{ t("purchasingCategoryTop") }}
                  <span class="text-red-600">*</span>
                </FieldLabel>
                <Select
                  :model-value="form.category"
                  :items="categoryItems"
                  :disabled="
                    isEditPage &&
                    ['office', 'production'].includes(editingCategory)
                  "
                  @update:model-value="(v) => (form.category = v)"
                >
                  <SelectTrigger class="h-11" :aria-invalid="fieldErrors.category ? 'true' : undefined">
                    <SelectValue :placeholder="t('purchasingCategoryPlaceholder')" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem
                        v-for="opt in categoryItems"
                        :key="opt.value"
                        :value="opt.value"
                      >
                        {{ opt.label }}
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldError v-if="fieldErrors.category">{{ fieldErrors.category }}</FieldError>
                <p
                  v-if="isEditPage && ['office', 'production'].includes(editingCategory)"
                  class="text-xs text-neutral-500"
                >
                  {{ t("purchasingCategoryLocked") }}
                </p>
              </Field>
              <Field>
                <FieldLabel>{{ t("urgency") }}</FieldLabel>
                <Select
                  :model-value="form.urgency"
                  :items="urgencyItems"
                  @update:model-value="(v) => (form.urgency = v)"
                >
                  <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem
                        v-for="item in urgencyItems"
                        :key="item.value"
                        :value="item.value"
                      >
                        {{ item.label }}
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field v-if="!isRequestor">
                <FieldLabel>{{ t("requestor") }}</FieldLabel>
                <Combobox
                  :model-value="form.requestor_id"
                  :items="colleagueItems"
                  :placeholder="t('selectRequestor')"
                  :search-placeholder="t('searchRequestor')"
                  :empty-text="t('noRequestorResults')"
                  remote
                  :loading="colleaguesLoading"
                  @update:model-value="(v) => (form.requestor_id = v ?? '')"
                  @search="(q) => loadColleagues(q)"
                />
              </Field>
              <Field>
                <FieldLabel>
                  {{ t("quotationNo") }}
                  <span class="text-neutral-400">({{ t("optional").toLowerCase() }})</span>
                </FieldLabel>
                <Input v-model="form.quotation_no" class="font-mono" />
              </Field>
              <Field class="sm:col-span-2">
                <FieldLabel>
                  {{ t("poNote") }}
                  <span class="text-neutral-400">({{ t("optional").toLowerCase() }})</span>
                </FieldLabel>
                <Input v-model="form.note" :placeholder="t('poNotePlaceholder')" />
                <p class="text-xs text-neutral-500">{{ t("poNoteHint") }}</p>
              </Field>
            </div>
          </FormSection>

          <FormSection
            :step="2"
            :title="t('purchasingStepItems')"
            :description="t('purchasingStepItemsHint')"
            :done="itemsReady"
          >
            <template #actions>
              <Button type="button" variant="outline" size="sm" class="h-8" @click="openAddItemDialog">
                <Plus class="h-3.5 w-3.5" />
                {{ t("addItem") }}
              </Button>
            </template>
            <div class="mb-4 grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>{{ t("supplierScope") }}</FieldLabel>
                <Select
                  :model-value="supplierMode"
                  :items="supplierModeItems"
                  @update:model-value="setSupplierMode"
                >
                  <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem
                        v-for="item in supplierModeItems"
                        :key="item.value"
                        :value="item.value"
                      >
                        {{ item.label }}
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <p class="text-xs text-neutral-500">{{ t("supplierScopeHint") }}</p>
              </Field>
              <Field v-if="supplierMode === 'all'">
                <FieldLabel>{{ t("supplier") }}</FieldLabel>
                <Combobox
                  :model-value="sharedSupplier || null"
                  :items="supplierItems"
                  :placeholder="t('supplierPlaceholder')"
                  :search-placeholder="t('supplierSearch')"
                  :empty-text="t('supplierEmpty')"
                  :loading="suppliersLoading"
                  show-clear
                  remote
                  creatable
                  @update:model-value="(v) => applySharedSupplier(v || '')"
                  @search="(q) => loadSupplierSuggestions(q)"
                />
                <p class="text-xs text-neutral-500">{{ t("supplierAllHint") }}</p>
              </Field>
            </div>
            <FieldError v-if="fieldErrors.items" class="mb-3" data-field="items">
              {{ fieldErrors.items }}
            </FieldError>
            <div
              v-if="!form.items.length"
              class="rounded-lg border border-dashed border-neutral-200 px-4 py-8 text-center text-sm text-neutral-500"
            >
              {{ t("itemsEmptyHint") }}
            </div>
            <ItemGroup v-else>
              <Item
                v-for="(item, index) in form.items"
                :key="index"
                variant="outline"
              >
                <ItemMedia v-if="itemThumbUrl(item)" variant="image">
                  <img :src="itemThumbUrl(item)" alt="" />
                </ItemMedia>
                <ItemMedia v-else variant="icon" class="size-10 rounded-sm border bg-muted">
                  <Package class="size-4 text-muted-foreground" />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>
                    {{
                      pickLocaleFromBilingual(item.item_name, locale) ||
                      item.item_name ||
                      t("itemName")
                    }}
                  </ItemTitle>
                  <ItemDescription>{{ itemListDescription(item) }}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    :aria-label="t('editItem')"
                    @click="openEditItemDialog(index)"
                  >
                    <Pencil class="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    class="text-red-600"
                    :aria-label="t('removeItem')"
                    @click="removeItemRow(index)"
                  >
                    <Trash2 class="size-3.5" />
                  </Button>
                </ItemActions>
              </Item>
            </ItemGroup>
            <p class="mt-3 text-xs text-neutral-500">{{ t("bilingualAutoHint") }}</p>
          </FormSection>

          <template #aside>
            <FormSummary
              :eyebrow="isEditPage ? t('editPurchasing') : t('requestPurchasing')"
              :title="isEditPage ? editingPoCode || t('poCodeAuto') : t('poCodeAuto')"
              :rows="summaryRows"
              :checklist="createChecklist"
            >
              <template #footer>
                <Button
                  type="submit"
                  class="w-full"
                  :loading="saving || translating"
                  :disabled="stockPhotoBusy"
                >
                  {{ isEditPage ? t("save") : t("requestPurchasing") }}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  class="w-full"
                  @click="leaveFormPage"
                >
                  {{ t("cancel") }}
                </Button>
              </template>
            </FormSummary>
          </template>
          <template #mobileBar>
            <div class="flex items-center justify-between gap-3">
              <p class="min-w-0 truncate font-mono text-sm font-semibold">
                {{ isEditPage ? editingPoCode || t("poCodeAuto") : t("poCodeAuto") }}
              </p>
              <Button
                type="submit"
                size="sm"
                class="h-11 shrink-0"
                :loading="saving || translating"
                :disabled="stockPhotoBusy"
              >
                {{ isEditPage ? t("save") : t("requestPurchasing") }}
              </Button>
            </div>
          </template>
        </FormLayout>
      </form>
    </div>

    <Dialog
      :open="itemDialogOpen"
      :title="itemDialogIndex == null ? t('addItem') : t('editItem')"
      class="max-w-lg"
      actions-class="grid grid-cols-2"
      @update:open="(v) => (itemDialogOpen = v)"
    >
      <div class="grid gap-4">
        <Field :invalid="Boolean(itemDialogErrors.name)">
          <FieldLabel>
            {{ t("itemName") }}
            <span class="text-red-600">*</span>
          </FieldLabel>
          <div
            v-if="itemDraft.stock_sku && !replacingItem && !proposalMode"
            class="rounded-lg border border-neutral-200 px-3 py-3"
          >
            <div class="flex items-start gap-3">
              <img
                v-if="stockFor(itemDraft)?.thumb"
                :src="stockFor(itemDraft).thumb"
                alt=""
                class="size-12 rounded-md border border-neutral-200 object-cover"
              />
              <div class="min-w-0 flex-1">
                <div class="font-medium">{{ draftNameInLocale }}</div>
                <div v-if="stockFor(itemDraft)?.description" class="text-xs font-medium text-neutral-800">
                  {{ stockFor(itemDraft).description }}
                </div>
                <div class="mt-1 font-mono text-xs text-neutral-500">{{ itemDraft.stock_sku }}</div>
                <div class="text-xs text-neutral-500">{{ itemDraft.unit }}</div>
              </div>
            </div>
            <Button type="button" variant="outline" size="sm" class="mt-3" @click="startReplaceItem">
              {{ t("replaceCatalogItem") }}
            </Button>
          </div>
          <div v-else-if="proposalMode" class="grid gap-3">
            <Field>
              <FieldLabel>{{ t("proposalName") }}</FieldLabel>
              <Input v-model="itemDraft.proposal.proposed_name" />
            </Field>
            <Field>
              <FieldLabel>{{ t("proposalSpec") }}</FieldLabel>
              <Input v-model="itemDraft.proposal.specification" />
              <FieldError v-if="itemDialogErrors.spec">{{ itemDialogErrors.spec }}</FieldError>
            </Field>
            <div v-if="proposalMatches.length" class="rounded-lg border border-neutral-200 p-3">
              <p class="text-xs text-neutral-500">{{ t("proposalMatches") }}</p>
              <button
                v-for="match in proposalMatches"
                :key="match.sku"
                type="button"
                class="mt-2 flex w-full items-start justify-between gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-neutral-100"
                @click="applyProposalMatch(match.sku)"
              >
                <span>
                  <span class="font-medium">{{ stockName(match) }}</span>
                  <span class="mt-0.5 block font-mono text-xs text-neutral-500">{{ match.sku }}</span>
                </span>
                <span class="text-xs">{{ t("useExistingItem") }}</span>
              </button>
            </div>
            <p class="text-xs text-amber-800">{{ t("proposalPending") }}</p>
            <Button type="button" variant="ghost" size="sm" @click="proposalMode = false">
              {{ t("backToCatalog") }}
            </Button>
          </div>
          <template v-else>
            <Combobox
              :model-value="itemDraft.stock_sku || null"
              :items="stockComboItems"
              :placeholder="t('itemNamePlaceholder')"
              :search-placeholder="t('stockItemSearch')"
              :empty-text="stockAvailable ? t('stockItemEmpty') : t('stockItemUnavailable')"
              :loading="stockLoading"
              :disabled="stockPhotoBusy"
              :invalid="Boolean(itemDialogErrors.name)"
              remote
              @update:model-value="(v) => onItemNamePick(v)"
              @search="(q) => loadStockItems(q)"
            />
            <div v-if="replacingItem" class="flex gap-2">
              <Button type="button" variant="outline" size="sm" @click="cancelReplaceItem">
                {{ t("cancel") }}
              </Button>
            </div>
            <p v-if="!stockAvailable" class="text-xs text-amber-700">
              {{ t("stockItemUnavailable") }}
              <Button type="button" variant="outline" size="sm" class="ml-2" @click="loadStockItems()">
                {{ t("retryCatalog") }}
              </Button>
            </p>
            <p v-else-if="!stockLoading && stockAvailable && stockComboItems.length === 0" class="text-xs text-neutral-500">
              {{ t("stockItemEmpty") }}
            </p>
            <Button type="button" variant="ghost" size="sm" class="justify-start px-0" @click="startProposal">
              {{ t("proposeNewItem") }}
            </Button>
          </template>
          <div
            v-if="stockFor(itemDraft)"
            :class="
              cn(
                'rounded-lg border px-3 py-2 text-xs leading-relaxed',
                stockLevelClass(stockFor(itemDraft)),
              )
            "
            role="status"
          >
            <div class="font-mono">{{ stockFor(itemDraft).sku }}</div>
            <div class="font-medium">
              {{ t("stockOnHand") }}:
              <span class="font-mono tabular-nums">{{ stockFor(itemDraft).stock }}</span>
              · {{ t("stockMinimum") }}:
              <span class="font-mono tabular-nums">{{ stockFor(itemDraft).min_stock }}</span>
            </div>
            <div>{{ stockLevelText(stockFor(itemDraft)) }}</div>
          </div>
          <FieldError v-if="itemDialogErrors.name">{{ itemDialogErrors.name }}</FieldError>
        </Field>
        <div class="grid gap-4 sm:grid-cols-2">
          <Field :invalid="Boolean(itemDialogErrors.qty)">
            <FieldLabel>
              {{ t("quantity") }}
              <span class="text-red-600">*</span>
            </FieldLabel>
            <Input
              v-model="itemDraft.quantity"
              type="number"
              min="0.01"
              step="any"
              class="font-mono tabular-nums"
              :invalid="Boolean(itemDialogErrors.qty)"
            />
            <FieldError v-if="itemDialogErrors.qty">{{ itemDialogErrors.qty }}</FieldError>
          </Field>
          <Field :invalid="Boolean(itemDialogErrors.unit)">
            <FieldLabel>
              {{ t("unit") }}
              <span class="text-red-600">*</span>
            </FieldLabel>
            <Combobox
              :model-value="selectedUnit(itemDraft.unit)"
              :items="unitItems"
              :placeholder="t('selectUnit')"
              :search-placeholder="t('searchUnit')"
              :empty-text="t('noUnitResults')"
              :disabled="Boolean(itemDraft.stock_sku) && !proposalMode"
              @update:model-value="(v) => (itemDraft.unit = v)"
            />
            <p v-if="unitLoadFailed" class="text-xs text-red-600">{{ t("unitLoadFailed") }}</p>
            <FieldError v-if="itemDialogErrors.unit">{{ itemDialogErrors.unit }}</FieldError>
          </Field>
        </div>
        <Field v-if="supplierMode === 'item'">
          <FieldLabel>{{ t("supplier") }}</FieldLabel>
          <Combobox
            :model-value="itemDraft.supplier || null"
            :items="supplierItems"
            :placeholder="t('supplierPlaceholder')"
            :search-placeholder="t('supplierSearch')"
            :empty-text="t('supplierEmpty')"
            :loading="suppliersLoading"
            show-clear
            remote
            creatable
            @update:model-value="(v) => (itemDraft.supplier = v || '')"
            @search="(q) => loadSupplierSuggestions(q)"
          />
          <p class="text-xs text-neutral-500">{{ t("supplierHint") }}</p>
        </Field>
        <Field>
          <FieldLabel>
            {{ t("specsNote") }}
            <span class="text-neutral-400">({{ t("optional").toLowerCase() }})</span>
          </FieldLabel>
          <Textarea v-model="itemDraft.note" :rows="2" />
        </Field>
        <Field>
          <FieldLabel>
            {{ t("purchasingPicture") }}
            <span class="text-neutral-400">({{ t("optional").toLowerCase() }})</span>
          </FieldLabel>
          <UploadImage
            v-model="itemDraft.pictureFile"
            :existing-images="itemDraft.existingPicture"
            @existing-removed="
              () => {
                itemDraft.existingPicture = [];
                itemDraft.picture = null;
              }
            "
          />
        </Field>
      </div>
      <template #actions>
        <Button type="button" variant="outline" class="h-11 w-full" @click="closeItemDialog">
          {{ t("cancel") }}
        </Button>
        <Button
          type="button"
          class="h-11 w-full"
          :disabled="stockPhotoBusy"
          @click="confirmItemDialog"
        >
          {{ itemDialogIndex == null ? t("addItem") : t("saveItem") }}
        </Button>
      </template>
    </Dialog>

    <Dialog
      :open="Boolean(linkTarget)"
      :title="t('linkCatalogItem')"
      class="max-w-lg"
      @update:open="(v) => { if (!v) linkTarget = null; }"
    >
      <Combobox
        :model-value="linkSku || null"
        :items="stockComboItems"
        :placeholder="t('itemNamePlaceholder')"
        :search-placeholder="t('stockItemSearch')"
        :empty-text="t('stockItemEmpty')"
        remote
        @update:model-value="(v) => (linkSku = v || '')"
        @search="(q) => loadStockItems(q)"
      />
      <template #actions>
        <Button type="button" variant="outline" class="h-11 w-full" @click="linkTarget = null">
          {{ t("cancel") }}
        </Button>
        <Button type="button" class="h-11 w-full" :disabled="!linkSku" @click="confirmLinkCatalog">
          {{ t("linkCatalogItem") }}
        </Button>
      </template>
    </Dialog>

    <div v-if="!isDetailPage && !isFormPage" class="space-y-6">
      <div class="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-neutral-900">
            {{ t("purchasingTitle") }}
          </h1>
          <p class="mt-1 text-sm text-neutral-500">
            {{ t("purchasingSubtitle") }}
          </p>
        </div>
        <Button
          v-if="canCreatePurchasing"
          class="h-11 gap-2"
          @click="openCreate"
        >
          <Plus class="h-4 w-4" />
          {{ t("requestPurchasing") }}
        </Button>
      </div>

      <Tabs
        v-if="canDecidePurchase"
        :model-value="listView"
        @update:model-value="setListView"
      >
        <TabsList>
          <TabsTrigger value="review">
            {{ t("reviewQueueTab") }}
            <span class="rounded-full bg-neutral-200/80 px-1.5 text-[10px] font-semibold tabular-nums text-neutral-700">
              {{ reviewCount }}
            </span>
          </TabsTrigger>
          <TabsTrigger value="all">{{ t("allRequestsTab") }}</TabsTrigger>
        </TabsList>
      </Tabs>

      <div class="space-y-3 rounded-xl border border-neutral-200 bg-white p-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-sm font-medium text-neutral-900">{{ t("searchPurchasing") }}</p>
          <Button
            v-if="listFiltersActive"
            type="button"
            size="sm"
            variant="ghost"
            @click="resetFilters"
          >
            {{ t("clearFilters") }}
          </Button>
        </div>
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div class="relative min-w-0 flex-1">
            <Search
              class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-neutral-400"
            />
            <Input
              v-model="filters.search"
              class="h-11 pl-9"
              :placeholder="t('searchPurchasing')"
            />
          </div>
          <Button
            variant="outline"
            class="h-11 shrink-0 gap-2"
            @click="showFilterModal = true"
          >
            <ListFilter class="h-4 w-4" />
            {{ t("openFilters") }}
            <Badge
              v-if="activeFilterCount"
              class="border-transparent bg-neutral-900 text-white"
            >
              {{ activeFilterCount }}
            </Badge>
          </Button>
        </div>
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div v-if="isSuperadmin" class="space-y-2">
            <Label>{{ t("filterCompany") }}</Label>
            <Combobox
              :model-value="companyFilter"
              :items="companyFilterItems"
              :placeholder="t('filterAllCompanies')"
              @update:model-value="
                async (v) => {
                  companyFilter = v || '';
                  await loadColleagues();
                  await load();
                }
              "
            />
          </div>
          <div class="space-y-2">
            <Label>{{ t("filterCategory") }}</Label>
            <Select
              :model-value="filters.category"
              :items="filterCategoryItems"
              @update:model-value="
                (v) => {
                  filters.category = v;
                  load();
                }
              "
            >
              <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem
                    v-for="item in filterCategoryItems"
                    :key="item.value"
                    :value="item.value"
                  >
                    {{ item.label }}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <div class="space-y-2">
            <Label>{{ t("filterUrgency") }}</Label>
            <Select
              :model-value="filters.urgency"
              :items="filterUrgencyItems"
              @update:model-value="
                (v) => {
                  filters.urgency = v;
                  load();
                }
              "
            >
              <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem
                    v-for="item in filterUrgencyItems"
                    :key="item.value"
                    :value="item.value"
                  >
                    {{ item.label }}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <div v-if="listView !== 'review'" class="space-y-2">
            <Label>{{ t("filterStatus") }}</Label>
            <Select
              :model-value="filters.status"
              :items="filterStatusItems"
              @update:model-value="
                (v) => {
                  filters.status = v;
                  load();
                }
              "
            >
              <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem
                    v-for="item in filterStatusItems"
                    :key="item.value"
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

      <Card>
        <!-- Mobile: card list -->
        <div class="space-y-3 p-3 md:hidden">
          <DataSkeleton v-if="loading" variant="cards" :rows="5" />
          <div
            v-else-if="sortedRows.length === 0"
            class="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-10 text-center text-sm text-neutral-500"
          >
            <ShoppingCart class="mx-auto mb-2 h-8 w-8 text-neutral-300" />
            {{
              listView === "review" && !listFiltersActive
                ? t("reviewQueueClear")
                : listFiltersActive
                  ? t("noPurchasingFiltered")
                  : t("noPurchasing")
            }}
          </div>
          <template v-else>
            <div
              v-for="row in sortedRows"
              :key="row.id"
              class="flex w-full flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-4 text-left transition-[transform,background-color] duration-150 ease-out active:scale-[0.99] active:bg-neutral-50"
              role="button"
              tabindex="0"
              @click="openDetail(row)"
              @keydown.enter.prevent="openDetail(row)"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <p class="font-mono text-sm font-semibold text-neutral-900">
                    {{ row.po_code }}
                  </p>
                  <p class="mt-0.5 line-clamp-2 text-sm text-neutral-600">
                    {{ orderNoteLabel(row) }}
                  </p>
                </div>
                <ChevronRight class="mt-0.5 h-4 w-4 shrink-0 text-neutral-400" />
              </div>
              <div class="flex flex-wrap gap-1.5">
                <Badge :class="statusBadgeClass(row.status)">
                  {{ labelStatus(row.status) }}
                </Badge>
                <Badge :class="urgencyBadgeClass(row.urgency)">
                  {{ labelUrgency(row.urgency) }}
                </Badge>
              </div>
              <div class="space-y-1 text-sm">
                <div>
                  <span class="font-medium text-neutral-900">{{
                    row.requestor_name || "—"
                  }}</span>
                  <span
                    v-if="row.requestor_email"
                    class="mt-0.5 block truncate text-xs text-neutral-500"
                  >
                    {{ row.requestor_email }}
                  </span>
                </div>
                <div>
                  <p class="text-xs text-neutral-500">
                    {{
                      itemCountLabel(row.item_count || row.items?.length || 0)
                    }}
                  </p>
                  <p class="line-clamp-2 whitespace-pre-line text-neutral-800">
                    {{ itemsPreview(row) }}
                  </p>
                </div>
                <p class="text-xs tabular-nums text-neutral-500">
                  {{ requestDateOnly(row.request_date) }}
                </p>
              </div>
              <div
                class="flex flex-wrap items-center justify-end gap-1 border-t border-neutral-100 pt-2"
                @click.stop
              >
                <DropdownMenu>
                  <DropdownMenuTrigger
                    class="h-9 w-9 text-neutral-700 hover:bg-neutral-100"
                    :aria-label="t('moreActions')"
                  >
                    <MoreHorizontal class="h-4 w-4" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem @select="openDetail(row)">
                      <Eye class="h-4 w-4" />
                      {{ t("viewDetail") }}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      :disabled="exportingPoId !== null"
                      @select="exportPo(row)"
                    >
                      <FileDown class="h-4 w-4" />
                      {{ t("exportPDF") }}
                    </DropdownMenuItem>
                    <DropdownMenuItem v-if="canEditRow(row)" @select="openEdit(row)">
                      <Pencil class="h-4 w-4" />
                      {{ t("editPurchasing") }}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator v-if="canEditRow(row)" />
                    <DropdownMenuItem
                      v-if="canEditRow(row)"
                      variant="destructive"
                      @select="askDelete(row)"
                    >
                      <Trash2 class="h-4 w-4" />
                      {{ t("delete") }}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          </template>
        </div>

        <!-- Desktop: table -->
        <div class="hidden overflow-x-auto md:block">
          <table class="w-full min-w-[56rem] text-left text-sm">
            <thead class="border-b border-neutral-100 bg-neutral-50/80 text-xs uppercase tracking-wide">
              <tr>
                <th class="px-4 py-3">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 font-medium text-neutral-500"
                    @click="toggleSort('po_code')"
                  >
                    {{ t("poCode") }}
                    <component :is="sortIcon('po_code')" class="h-3.5 w-3.5" />
                  </button>
                </th>
                <th class="px-4 py-3">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 font-medium text-neutral-500"
                    @click="toggleSort('requestor_name')"
                  >
                    {{ t("requestor") }}
                    <component :is="sortIcon('requestor_name')" class="h-3.5 w-3.5" />
                  </button>
                </th>
                <th class="px-4 py-3">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 font-medium text-neutral-500"
                    @click="toggleSort('item_count')"
                  >
                    {{ t("items") }}
                    <component :is="sortIcon('item_count')" class="h-3.5 w-3.5" />
                  </button>
                </th>
                <th class="px-4 py-3">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 font-medium text-neutral-500"
                    @click="toggleSort('urgency')"
                  >
                    {{ t("urgency") }}
                    <component :is="sortIcon('urgency')" class="h-3.5 w-3.5" />
                  </button>
                </th>
                <th class="px-4 py-3">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 font-medium text-neutral-500"
                    @click="toggleSort('status')"
                  >
                    {{ t("purchasingStatus") }}
                    <component :is="sortIcon('status')" class="h-3.5 w-3.5" />
                  </button>
                </th>
                <th class="px-4 py-3">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 font-medium text-neutral-500"
                    @click="toggleSort('request_date')"
                  >
                    {{ t("requestDate") }}
                    <component :is="sortIcon('request_date')" class="h-3.5 w-3.5" />
                  </button>
                </th>
                <th class="px-4 py-3">
                  <span class="sr-only">{{ t("moreActions") }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="loading">
                <td colspan="7" class="p-0">
                  <DataSkeleton variant="table" :rows="6" :cols="7" />
                </td>
              </tr>
              <tr v-else-if="sortedRows.length === 0">
                <td colspan="7" class="px-4 py-12 text-center text-neutral-500">
                  <ShoppingCart class="mx-auto mb-2 h-8 w-8 text-neutral-300" />
                  {{
                    listView === "review" && !listFiltersActive
                      ? t("reviewQueueClear")
                      : listFiltersActive
                        ? t("noPurchasingFiltered")
                        : t("noPurchasing")
                  }}
                </td>
              </tr>
              <tr
                v-for="row in sortedRows"
                :key="row.id"
                class="cursor-pointer border-b border-neutral-100 last:border-0 hover:bg-neutral-50"
                @click="openDetail(row)"
              >
                <td class="allow-wrap max-w-[16rem] px-4 py-3">
                  <button
                    type="button"
                    class="font-mono font-medium text-neutral-900 underline-offset-2 hover:underline"
                    @click.stop="openDetail(row)"
                  >
                    {{ row.po_code }}
                  </button>
                  <div class="mt-0.5 line-clamp-2 text-neutral-600">
                    {{ orderNoteLabel(row) }}
                  </div>
                </td>
                <td class="px-4 py-3">
                  <div class="font-medium">{{ row.requestor_name || "—" }}</div>
                  <div class="text-xs text-neutral-500">
                    {{ row.requestor_email }}
                  </div>
                </td>
                <td class="allow-wrap max-w-[16rem] px-4 py-3">
                  <div class="text-xs text-neutral-500">
                    {{ itemCountLabel(row.item_count || row.items?.length || 0) }}
                  </div>
                  <div class="line-clamp-2 whitespace-pre-line font-medium">
                    {{ itemsPreview(row) }}
                  </div>
                </td>
                <td class="whitespace-nowrap px-4 py-3">
                  <Badge :class="urgencyBadgeClass(row.urgency)">
                    {{ labelUrgency(row.urgency) }}
                  </Badge>
                </td>
                <td class="whitespace-nowrap px-4 py-3">
                  <Badge :class="statusBadgeClass(row.status)">
                    {{ labelStatus(row.status) }}
                  </Badge>
                </td>
                <td class="whitespace-nowrap px-4 py-3 tabular-nums text-neutral-600">
                  {{ requestDateOnly(row.request_date) }}
                </td>
                <td class="px-4 py-3" @click.stop>
                  <div class="flex items-center justify-end gap-1">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        class="h-9 w-9 text-neutral-700 hover:bg-neutral-100"
                        :aria-label="t('moreActions')"
                      >
                        <MoreHorizontal class="h-4 w-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem @select="openDetail(row)">
                          <Eye class="h-4 w-4" />
                          {{ t("viewDetail") }}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          :disabled="exportingPoId !== null"
                          @select="exportPo(row)"
                        >
                          <FileDown class="h-4 w-4" />
                          {{ t("exportPDF") }}
                        </DropdownMenuItem>
                        <DropdownMenuItem v-if="canEditRow(row)" @select="openEdit(row)">
                          <Pencil class="h-4 w-4" />
                          {{ t("editPurchasing") }}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator v-if="canEditRow(row)" />
                        <DropdownMenuItem
                          v-if="canEditRow(row)"
                          variant="destructive"
                          @select="askDelete(row)"
                        >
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
      </Card>
    </div>

    <!-- Filters -->
    <Dialog
      :open="showFilterModal"
      :title="t('openFilters')"
      class="max-w-lg"
      actions-class="grid w-full grid-cols-2 gap-2"
      @update:open="(v) => (showFilterModal = v)"
    >
      <div class="space-y-4">
        <div v-if="isSuperadmin" class="space-y-2">
          <Label>{{ t("filterCompany") }}</Label>
          <Combobox
            :model-value="companyFilter"
            :items="companyFilterItems"
            :placeholder="t('filterAllCompanies')"
            @update:model-value="(v) => (companyFilter = v || '')"
          />
        </div>
        <div class="space-y-2">
          <Label>{{ t("filterCategory") }}</Label>
          <Select
            :model-value="filters.category"
            :items="filterCategoryItems"
            @update:model-value="(v) => (filters.category = v)"
          >
            <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem
                  v-for="item in filterCategoryItems"
                  :key="item.value"
                  :value="item.value"
                >
                  {{ item.label }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div class="space-y-2">
          <Label>{{ t("filterUrgency") }}</Label>
          <Select
            :model-value="filters.urgency"
            :items="filterUrgencyItems"
            @update:model-value="(v) => (filters.urgency = v)"
          >
            <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem
                  v-for="item in filterUrgencyItems"
                  :key="item.value"
                  :value="item.value"
                >
                  {{ item.label }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div class="space-y-2">
          <Label>{{ t("filterStatus") }}</Label>
          <Select
            :model-value="filters.status"
            :items="filterStatusItems"
            @update:model-value="(v) => (filters.status = v)"
          >
            <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem
                  v-for="item in filterStatusItems"
                  :key="item.value"
                  :value="item.value"
                >
                  {{ item.label }}
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
          <div v-if="!isRequestor" class="space-y-2">
            <Label>{{ t("filterRequestor") }}</Label>
          <Combobox
            :model-value="filters.requestorId"
            :items="filterRequestorItems"
            :placeholder="t('filterAllRequestors')"
            @update:model-value="(v) => (filters.requestorId = v || '')"
          />
        </div>
        <div class="grid gap-4 sm:grid-cols-2">
          <div class="space-y-2">
            <Label>{{ t("filterDateFrom") }}</Label>
            <DatePicker
              :model-value="filters.dateFrom"
              @update:model-value="(v) => (filters.dateFrom = v)"
            />
          </div>
          <div class="space-y-2">
            <Label>{{ t("filterDateTo") }}</Label>
            <DatePicker
              :model-value="filters.dateTo"
              @update:model-value="(v) => (filters.dateTo = v)"
            />
          </div>
        </div>
      </div>
      <template #actions>
        <Button variant="outline" class="h-11 w-full" @click="resetFilters">
          {{ t("resetFilters") }}
        </Button>
        <Button class="h-11 w-full" @click="applyFiltersFromModal">
          {{ t("applyFilters") }}
        </Button>
      </template>
    </Dialog>

    <!-- Detail PO -->
    <div
      v-if="isDetailPage"
      class="@container mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-5"
    >
      <header class="min-w-0 space-y-2">
        <Button
          variant="ghost"
          size="sm"
          class="-ml-2 h-8 px-2.5 text-neutral-600"
          @click="backFromDetail"
        >
          <ArrowLeft class="h-4 w-4" />
          {{ t("navPurchasing") }}
        </Button>
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
            <h1 class="text-2xl font-semibold tracking-tight text-neutral-900">
              <span v-if="detailItem" class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span class="break-all font-mono tracking-tight">{{ detailItem.po_code }}</span>
                <span class="flex flex-wrap items-center gap-1.5">
                  <Badge :class="statusBadgeClass(detailItem.status)">
                    {{ labelStatus(detailItem.status) }}
                  </Badge>
                  <Badge :class="urgencyBadgeClass(detailItem.urgency)">
                    {{ labelUrgency(detailItem.urgency) }}
                  </Badge>
                </span>
              </span>
              <span
                v-else-if="loading"
                class="inline-block h-8 w-56 animate-pulse rounded-md bg-neutral-200"
                aria-hidden="true"
              />
              <span v-else>{{ t("navPurchasing") }}</span>
            </h1>
            <p v-if="detailItem" class="mt-1 break-words text-sm text-neutral-500">
              {{ detailPartyLine(detailItem) }}
            </p>
          </div>
          <div v-if="detailItem" class="ml-auto flex w-full min-w-0 flex-wrap items-center justify-end gap-2 sm:w-auto">
            <Button
              v-if="canUpdateOperationalStatus"
              size="sm"
              class="h-8"
              @click="startStatusEdit"
            >
              {{ t("updateStatus") }}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                class="h-8 gap-1 px-2.5 text-sm text-neutral-700 hover:bg-neutral-100"
                :aria-label="t('moreActions')"
              >
                <MoreHorizontal class="h-4 w-4" />
                <span>{{ t("moreActions") }}</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  :disabled="exportingPoId !== null"
                  @select="exportPo(detailItem)"
                >
                  <FileDown class="h-4 w-4" />
                  {{ t("exportPDF") }}
                </DropdownMenuItem>
                <DropdownMenuItem
                  v-if="canEditRow(detailItem)"
                  @select="openEdit(detailItem)"
                >
                  <Pencil class="h-4 w-4" />
                  {{ t("editPurchasing") }}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>

      <div
        v-if="loading && !detailItem"
        class="grid gap-4 md:grid-cols-2"
        aria-busy="true"
      >
        <p class="sr-only" role="status">{{ t("loading") }}</p>
        <DataSkeleton variant="cards" :rows="2" />
      </div>

      <template v-else-if="detailItem">
        <Tabs :model-value="detailTab" class="min-w-0" @update:model-value="setDetailTab">
          <TabsList class="max-w-full overflow-x-auto">
            <TabsTrigger value="detail">{{ t("poTabDetail") }}</TabsTrigger>
            <TabsTrigger value="logistics">
              {{ t("poTabLogistics") }}
              <span class="rounded-full bg-neutral-200/80 px-1.5 text-[10px] font-semibold tabular-nums text-neutral-700">
                {{ linkedIncomingDocs.length }}
              </span>
            </TabsTrigger>
            <TabsTrigger value="gudang">
              {{ t("poTabGudang") }}
              <span class="rounded-full bg-neutral-200/80 px-1.5 text-[10px] font-semibold tabular-nums text-neutral-700">
                {{ gudangLineCount }}
              </span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="detail" class="mt-3">
            <div class="grid min-w-0 items-start gap-5 @min-[56rem]:grid-cols-[minmax(0,1fr)_20rem] @min-[72rem]:grid-cols-[minmax(0,1fr)_22rem]">
              <div class="flex min-w-0 flex-col gap-4">
                <Card id="items" class="min-w-0">
                  <CardHeader>
                    <CardTitle class="flex flex-wrap items-center gap-2">
                      {{ t("items") }}
                      <span class="rounded-full bg-neutral-200/80 px-1.5 text-[11px] font-semibold tabular-nums text-neutral-700">
                        {{ detailItem.items?.length || 0 }}
                      </span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent class="px-0">
                    <div class="max-w-full overflow-x-auto">
                      <table class="w-full text-left text-sm">
                        <thead class="text-xs text-neutral-500">
                          <tr class="border-b border-neutral-200">
                            <th class="px-6 py-2 text-left font-medium">{{ t("itemName") }}</th>
                            <th class="px-3 py-2 text-right font-medium">{{ t("quantity") }}</th>
                            <th v-if="showItemSupplierColumn" class="px-3 py-2 text-left font-medium">{{ t("supplier") }}</th>
                            <th v-if="showItemStatusColumn" class="px-6 py-2 text-left font-medium">{{ t("purchasingStatus") }}</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr
                            v-for="(item, idx) in detailItem.items || []"
                            :key="item.id || idx"
                            class="border-b border-neutral-100 last:border-0"
                          >
                            <td class="px-6 py-2.5">
                              <div class="flex min-w-0 items-start gap-3">
                                <div class="flex shrink-0 gap-1">
                                  <button
                                    v-if="getImageUrl(item.picture)"
                                    type="button"
                                    :aria-label="t('purchasingPicture')"
                                    @click="openImagePreview(item.picture)"
                                  >
                                    <img
                                      :src="getImageUrl(item.picture)"
                                      :alt="t('purchasingPicture')"
                                      class="h-10 w-10 rounded-md object-cover"
                                    />
                                  </button>
                                  <button
                                    v-if="getImageUrl(item.received_proof_image)"
                                    type="button"
                                    :aria-label="t('receivedProof')"
                                    @click="openImagePreview(item.received_proof_image)"
                                  >
                                    <img
                                      :src="getImageUrl(item.received_proof_image)"
                                      :alt="t('receivedProof')"
                                      class="h-10 w-10 rounded-md object-cover"
                                    />
                                  </button>
                                </div>
                                <div class="min-w-0">
                                  <div class="break-words font-medium">
                                    {{ displayLocalized(item.item_name) }}
                                  </div>
                                  <div
                                    v-if="detailItem.category === 'mixed'"
                                    class="text-xs text-neutral-500"
                                  >
                                    {{ labelCategory(item.category) }}
                                  </div>
                                  <div
                                    v-if="item.note"
                                    class="mt-1 break-words text-xs text-neutral-500"
                                  >
                                    {{ displayLocalized(item.note) }}
                                  </div>
                                  <div
                                    v-if="item.catalog_status === 'proposed' || item.catalog_status === 'needs_info'"
                                    class="mt-1 text-xs text-amber-800"
                                  >
                                    {{ item.catalog_status === "needs_info" ? (item.proposal?.amendReason || t("proposalPending")) : t("proposalPending") }}
                                  </div>
                                  <div
                                    v-if="item.stock_sku"
                                    class="mt-1 font-mono text-xs text-neutral-500"
                                  >
                                    {{ item.stock_sku }}
                                  </div>
                                  <Button
                                    v-if="canFullEdit && !item.stock_sku && (item.fulfillment_type || 'inventory') === 'inventory'"
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    class="mt-2"
                                    @click="openLinkCatalog(item)"
                                  >
                                    {{ t("linkCatalogItem") }}
                                  </Button>
                                  <div
                                    v-if="item.workflow_linked"
                                    class="mt-1 text-xs tabular-nums text-neutral-500"
                                  >
                                    {{ t("receivedQty") }}
                                    {{ item.accepted_qty || 0 }} / {{ item.ordered_qty || item.quantity }}
                                    <span v-if="Number(item.outstanding_qty) > 0">
                                      · {{ t("remainingQty") }} {{ item.outstanding_qty }}
                                    </span>
                                  </div>
                                  <div
                                    v-if="receiptsForItem(item).length"
                                    class="mt-1 break-all font-mono text-xs text-neutral-500"
                                  >
                                    {{
                                      [...new Set(receiptsForItem(item).map((row) => row.document_number).filter(Boolean))].join(", ")
                                    }}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td class="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                              {{ item.quantity }} {{ labelUnit(item.unit) }}
                            </td>
                            <td v-if="showItemSupplierColumn" class="break-words px-3 py-2.5 text-neutral-700">
                              {{ item.supplier || "—" }}
                            </td>
                            <td v-if="showItemStatusColumn" class="whitespace-nowrap px-6 py-2.5">
                              <Badge :class="statusBadgeClass(item.status)">
                                {{ labelStatus(item.status) }}
                              </Badge>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>

                <Card class="min-w-0">
                  <CardHeader>
                    <CardTitle>{{ t("requestDetailCard") }}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <FactGrid>
                      <Fact :label="t('purchasingCategory')">
                        <Badge v-if="detailCategoryLabel" variant="outline">
                          {{ detailCategoryLabel }}
                        </Badge>
                        <span v-else class="text-neutral-400">—</span>
                      </Fact>
                      <Fact :label="t('quotationNo')">
                        <span
                          v-if="detailItem.quotation_no"
                          class="break-all font-mono font-semibold tracking-tight"
                        >
                          {{ detailItem.quotation_no }}
                        </span>
                        <span v-else class="text-neutral-400">—</span>
                      </Fact>
                      <Fact :label="t('requestor')" wide>
                        <span class="break-words font-medium">{{ detailItem.requestor_name || "—" }}</span>
                        <span v-if="detailItem.requestor_email" class="block break-all text-xs text-neutral-500">
                          {{ detailItem.requestor_email }}
                        </span>
                      </Fact>
                      <Fact
                        v-if="detailItem.created_by_id && detailItem.created_by_id !== detailItem.requestor_id"
                        :label="t('submittedBy')"
                        wide
                      >
                        <span class="break-words font-medium">{{ detailItem.created_by_name || "—" }}</span>
                      </Fact>
                      <Fact v-if="uniformSupplier" :label="t('supplier')" wide>
                        <span class="break-words font-medium">{{ uniformSupplier }}</span>
                      </Fact>
                      <Fact
                        v-if="detailItem.status === 'approved' || detailItem.status === 'rejected'"
                        :label="t('decisionTime')"
                        wide
                      >
                        <span class="text-sm text-neutral-700">
                          {{
                            t("decidedAt").replace(
                              "{when}",
                              formatLocaleDateTime(detailItem.status_updated_at, locale) || "—",
                            )
                          }}
                        </span>
                      </Fact>
                      <Fact
                        v-if="detailItem.status === 'rejected' && detailItem.reject_reason"
                        :label="t('rejectReason')"
                        wide
                      >
                        <span class="whitespace-pre-line break-words text-neutral-700">{{ detailItem.reject_reason }}</span>
                      </Fact>
                      <Fact :label="t('poNote')" wide>
                        <span
                          v-if="displayLocalized(detailItem.note) || detailItem.note"
                          class="whitespace-pre-line break-words text-neutral-700"
                        >{{ displayLocalized(detailItem.note) || detailItem.note }}</span>
                        <span v-else class="text-neutral-400">—</span>
                      </Fact>
                    </FactGrid>
                  </CardContent>
                </Card>
              </div>

              <aside class="hidden min-w-0 @min-[56rem]:sticky @min-[56rem]:top-0 @min-[56rem]:block @min-[56rem]:self-start">
                <Card class="min-w-0">
                  <CardHeader>
                    <CardTitle>{{ t("requestReviewCard") }}</CardTitle>
                  </CardHeader>
                  <CardContent class="space-y-4">
                    <FactGrid>
                      <Fact :label="t('requestor')" wide>
                        <span class="break-words font-medium">{{ detailItem.requestor_name || "—" }}</span>
                      </Fact>
                      <Fact :label="t('purchasingCategory')" wide>
                        <span v-if="detailCategoryLabel" class="font-medium">{{ detailCategoryLabel }}</span>
                        <span v-else class="text-neutral-400">—</span>
                      </Fact>
                      <Fact :label="t('items')" wide>
                        <span class="font-medium tabular-nums">{{ itemKindCountLabel }}</span>
                      </Fact>
                    </FactGrid>
                    <div
                      v-if="showDecisionBar"
                      class="grid grid-cols-2 gap-2"
                    >
                      <Button
                        variant="outline"
                        class="h-11 min-h-11 border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800"
                        :disabled="deciding"
                        @click="openDecision('rejected', $event)"
                      >
                        {{ t("rejectPurchase") }}
                      </Button>
                      <Button
                        variant="success"
                        class="h-11 min-h-11"
                        :disabled="deciding"
                        @click="openDecision('approved', $event)"
                      >
                        {{ t("approvePurchase") }}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </aside>
            </div>
          </TabsContent>

          <TabsContent value="logistics" class="mt-3 flex flex-col gap-5">
          <DataSkeleton v-if="linkedIncomingLoading" variant="cards" :rows="2" />
          <p v-else-if="linkedIncomingError" class="text-sm text-neutral-500">
            {{ linkedIncomingError }}
          </p>
          <p v-else-if="!linkedIncomingDocs.length" class="text-sm text-neutral-500">
            {{ t("barangMasukNone") }}
          </p>
          <section
            v-for="doc in linkedIncomingDocs"
            :key="doc.id"
            class="flex min-w-0 flex-col gap-4"
          >
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-3">
                <h2 class="font-mono text-lg font-semibold tracking-tight text-neutral-900">
                  {{ doc.documentNumber }}
                </h2>
                <Badge :class="stockSyncBadgeClass(doc.stockSyncStatus)">
                  {{ stockSyncLabel(doc.stockSyncStatus) }}
                </Badge>
              </div>
              <p class="mt-1 text-sm text-neutral-500">
                {{ doc.receiverName || "—" }}
                <span aria-hidden="true"> · </span>
                {{ doc.supplier || "—" }}
              </p>
            </div>
            <div class="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>{{ t("barangMasukDokumen") }}</CardTitle>
                </CardHeader>
                <CardContent>
                <FactGrid>
                  <Fact :label="t('barangMasukNumber')">
                    <span class="font-mono font-semibold tracking-tight">
                      {{ doc.documentNumber }}
                    </span>
                  </Fact>
                  <Fact :label="t('barangMasukDate')">
                    <span class="tabular-nums">
                      {{ formatLocaleDate(doc.documentDate, locale) }}
                    </span>
                  </Fact>
                  <Fact :label="t('barangMasukCategory')">
                      <Badge
                        v-if="doc.categoryName || doc.category"
                        variant="outline"
                        class="max-w-48 truncate text-neutral-700"
                      >
                        {{ doc.categoryName || doc.category }}
                      </Badge>
                      <span v-else class="text-neutral-400">—</span>
                  </Fact>
                  <Fact :label="t('barangMasukVehicle')">
                      <Badge
                        v-if="doc.vehicleNumber"
                        variant="outline"
                        class="font-mono text-neutral-800"
                      >
                        {{ doc.vehicleNumber }}
                      </Badge>
                      <span v-else class="text-neutral-400">—</span>
                  </Fact>
                  <Fact :label="t('barangMasukSummary')" wide>
                    <span v-if="doc.itemSummary" class="whitespace-pre-line text-neutral-700">
                      {{ doc.itemSummary }}
                    </span>
                    <span v-else class="text-neutral-400">—</span>
                  </Fact>
                  <Fact :label="t('barangMasukNotes')" wide>
                    <span v-if="doc.notes" class="whitespace-pre-line text-neutral-600">
                      {{ doc.notes }}
                    </span>
                    <span v-else class="text-neutral-400">—</span>
                  </Fact>
                </FactGrid>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>{{ t("barangMasukPihak") }}</CardTitle>
                </CardHeader>
                <CardContent>
                <FactGrid>
                  <Fact :label="t('barangMasukSupplier')" wide>
                    <span class="font-medium">{{ doc.supplier || "—" }}</span>
                  </Fact>
                  <Fact :label="t('barangMasukReceiver')">
                    {{ doc.receiverName || "—" }}
                  </Fact>
                  <Fact :label="t('barangMasukCreatedBy')">
                      <span class="font-medium">{{ doc.createdBy || "—" }}</span>
                      <span class="block text-xs tabular-nums text-neutral-500">
                        {{ formatIncomingDateTime(doc.createdAt) }}
                      </span>
                  </Fact>
                </FactGrid>
                </CardContent>
              </Card>

              <Card class="md:col-span-2">
                <CardHeader>
                  <CardTitle>{{ t("barangMasukLampiran") }}</CardTitle>
                </CardHeader>
                <CardContent>
                <div class="grid gap-5 md:grid-cols-2">
                  <div class="space-y-2">
                    <p class="text-xs font-medium text-neutral-500">
                      {{ t("barangMasukDeliveryPhotos") }}
                    </p>
                    <div
                      v-if="doc.deliveryNotes?.length"
                      class="grid grid-cols-2 gap-2"
                    >
                      <template v-for="note in doc.deliveryNotes" :key="note.storageKey">
                        <iframe
                          v-if="note.isPdf && note.previewUrl"
                          :title="note.originalFileName || doc.documentNumber"
                          :src="note.previewUrl"
                          class="col-span-2 h-72 w-full rounded-xl border border-neutral-200"
                        />
                        <button
                          v-else-if="note.previewUrl"
                          type="button"
                          class="overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50"
                          :aria-label="t('receivedProof')"
                          @click="previewImageUrl = note.previewUrl"
                        >
                          <img
                            :src="note.previewUrl"
                            :alt="note.originalFileName || ''"
                            class="aspect-[4/3] w-full object-contain"
                          />
                        </button>
                      </template>
                    </div>
                    <p v-else class="text-sm text-neutral-400">—</p>
                  </div>
                  <div class="space-y-2">
                    <p class="text-xs font-medium text-neutral-500">
                      {{ t("barangMasukGoodsPhotos") }}
                      <span
                        v-if="doc.goodsPhotos?.length"
                        class="ml-1 tabular-nums"
                      >({{ doc.goodsPhotos.length }})</span>
                    </p>
                    <div
                      v-if="doc.goodsPhotos?.length"
                      class="grid grid-cols-2 gap-2"
                    >
                      <button
                        v-for="photo in doc.goodsPhotos"
                        :key="photo.storageKey"
                        type="button"
                        class="overflow-hidden rounded-xl border border-neutral-200"
                        :disabled="!photo.previewUrl"
                        :aria-label="t('receivedProof')"
                        @click="photo.previewUrl && (previewImageUrl = photo.previewUrl)"
                      >
                        <img
                          v-if="photo.previewUrl"
                          :src="photo.previewUrl"
                          :alt="photo.originalFileName || ''"
                          class="aspect-square w-full object-cover"
                        />
                        <div
                          v-if="photo.originalFileName"
                          class="truncate px-1 py-1 text-xs text-neutral-500"
                        >
                          {{ photo.originalFileName }}
                        </div>
                      </button>
                    </div>
                    <p v-else class="text-sm text-neutral-400">—</p>
                  </div>
                </div>
                </CardContent>
              </Card>
            </div>
          </section>
          </TabsContent>

          <TabsContent value="gudang" class="mt-3 flex flex-col gap-4">
            <DataSkeleton v-if="linkedIncomingLoading" variant="cards" :rows="2" />
            <p v-else-if="linkedIncomingError" class="text-sm text-neutral-500">
              {{ linkedIncomingError }}
            </p>
            <p v-else-if="!linkedIncomingDocs.length" class="text-sm text-neutral-500">
            {{ t("barangMasukNone") }}
          </p>
            <Card v-for="doc in linkedIncomingDocs" :key="`stock-${doc.id}`">
              <CardHeader>
                <CardTitle class="flex flex-wrap items-center gap-2">
                  <span class="font-mono tracking-tight">{{ doc.documentNumber }}</span>
                  <Badge :class="stockSyncBadgeClass(doc.stockSyncStatus)">
                    {{ stockSyncLabel(doc.stockSyncStatus) }}
                  </Badge>
                  <Badge
                    v-if="doc.items?.length"
                    class="border-transparent bg-sky-50 text-sky-700"
                  >
                    {{ t("stockMovementIn") }}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent class="px-0">
                <div v-if="doc.items?.length" class="max-w-full overflow-x-auto">
                  <table class="w-full min-w-[32rem] text-left text-sm">
                    <thead class="text-xs text-neutral-500">
                      <tr class="border-b border-neutral-200">
                        <th class="px-6 py-2 text-left font-medium">{{ t("barangMasukSku") }}</th>
                        <th class="px-3 py-2 text-left font-medium">{{ t("barangMasukItemName") }}</th>
                        <th class="px-3 py-2 text-right font-medium">{{ t("barangMasukQty") }}</th>
                        <th class="px-3 py-2 text-left font-medium">{{ t("barangMasukBatch") }}</th>
                        <th class="px-6 py-2 text-left font-medium">{{ t("barangMasukExpiry") }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr
                        v-for="item in doc.items"
                        :key="item.id"
                        class="border-b border-neutral-100 last:border-0"
                      >
                        <td class="px-6 py-2.5">
                          <Badge v-if="item.sku" variant="outline" class="font-mono text-neutral-800">
                            {{ item.sku }}
                          </Badge>
                          <span v-else class="text-neutral-400">—</span>
                        </td>
                        <td class="px-3 py-2.5 font-medium text-neutral-900">{{ item.itemName || "—" }}</td>
                        <td class="px-3 py-2.5 text-right font-mono tabular-nums">{{ item.quantity }}</td>
                        <td class="px-3 py-2.5">
                          <Badge v-if="item.batchNo" variant="outline" class="font-mono text-neutral-800">
                            {{ item.batchNo }}
                          </Badge>
                          <span v-else class="text-neutral-400">—</span>
                        </td>
                        <td class="px-6 py-2.5 tabular-nums text-neutral-700">
                          {{ item.expirationDate ? formatLocaleDate(item.expirationDate, locale) : "—" }}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p v-else class="px-6 pb-2 text-sm text-neutral-400">—</p>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <Card
          v-if="detailTab === 'detail' && canCommercial && (detailItem.workflow_linked || detailItem.delivery_status)"
          class="min-w-0"
        >
          <CardHeader>
            <CardTitle>{{ t("supplierInvoice") }}</CardTitle>
          </CardHeader>
          <CardContent class="space-y-4 text-sm">
        <p class="text-neutral-600">{{ t("invoiceWaiting") }}: {{ workflowLabel(detailItem.invoice_status) }}</p>
        <div class="space-y-4">
          <div v-for="invoice in detailItem.invoices || []" :key="invoice.id" class="space-y-3 border-b border-neutral-200 pb-4">
            <div class="flex flex-wrap items-center gap-2">
              <p class="font-medium text-neutral-900">{{ invoice.invoice_number }} · {{ workflowLabel(invoice.status) }}</p>
              <Button
                v-if="invoice.attachment_path"
                type="button"
                variant="outline"
                class="h-9"
                @click="openInvoiceFile(invoice.id)"
              >
                {{ t("viewInvoice") }}
              </Button>
            </div>
            <ul v-if="invoice.lines?.length" class="space-y-1 text-neutral-700">
              <li v-for="line in invoice.lines" :key="`${invoice.id}-${line.item_id}`" class="tabular-nums">
                {{ displayLocalized(line.item_name) }} · {{ line.quantity }} {{ line.unit }} · {{ line.unit_price ?? "—" }}
              </li>
            </ul>
            <div class="flex flex-col gap-2 sm:flex-row">
              <Input v-model="varianceReason" :placeholder="t('varianceReason')" class="h-11" />
              <Button class="h-11" :loading="matchingInvoiceId === invoice.id" @click="matchInvoice(invoice.id, false)">
                {{ t("matchInvoice") }}
              </Button>
              <Button variant="outline" class="h-11" :loading="matchingInvoiceId === invoice.id" @click="matchInvoice(invoice.id, true)">
                {{ t("acceptVariance") }}
              </Button>
            </div>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <div class="space-y-2">
              <Label>{{ t("invoiceNumber") }}</Label>
              <Input v-model="invoiceDraft.number" class="h-11" />
            </div>
            <div class="space-y-2">
              <Label>{{ t("invoiceDate") }}</Label>
              <Input v-model="invoiceDraft.date" type="date" class="h-11" />
            </div>
            <div class="space-y-2">
              <Label>{{ t("invoiceTotal") }}</Label>
              <Input v-model="invoiceDraft.total" inputmode="decimal" class="h-11" />
            </div>
            <div class="space-y-2">
              <Label>{{ t("items") }}</Label>
              <Select
                :model-value="invoiceDraft.itemId"
                :items="invoiceItemChoices"
                @update:model-value="(value) => { invoiceDraft.itemId = value; }"
              >
                <SelectTrigger class="h-11 w-full">
                  <SelectValue :placeholder="t('items')" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem v-for="item in invoiceItemChoices" :key="item.value" :value="item.value">
                      {{ item.label }}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <div class="space-y-2">
              <Label>{{ t("quantity") }}</Label>
              <Input v-model="invoiceDraft.quantity" inputmode="decimal" class="h-11" />
            </div>
            <div class="space-y-2">
              <Label>{{ t("unitPrice") }}</Label>
              <Input v-model="invoiceDraft.unitPrice" inputmode="decimal" class="h-11" />
            </div>
            <div class="space-y-2 sm:col-span-2">
              <Label>{{ t("supplierInvoice") }}</Label>
              <Input
                type="file"
                accept="application/pdf,image/*"
                class="h-11"
                @change="(event) => { invoiceDraft.file = event.target.files?.[0] || null; }"
              />
            </div>
            <Button class="h-11 sm:col-span-2" :loading="savingInvoice" @click="saveInvoice">
              {{ t("saveInvoice") }}
            </Button>
          </div>
        </div>
          </CardContent>
        </Card>
        <Card
          v-if="detailTab === 'detail' && canFullEdit && detailItem.items?.some((item) => item.status === 'approved')"
          class="min-w-0"
        >
          <CardHeader>
            <CardTitle>{{ t("placeOrder") }}</CardTitle>
          </CardHeader>
          <CardContent class="grid gap-3 sm:grid-cols-2">
            <div class="space-y-2">
              <Label>{{ t("supplier") }}</Label>
              <Input v-model="placeSupplier" class="h-11" />
            </div>
            <div class="space-y-2">
              <Label>{{ t("destination") }}</Label>
              <Input v-model="placeDestination" class="h-11" />
            </div>
            <Button class="h-11 sm:col-span-2" :loading="placingOrder" @click="placeLinkedOrder">
              {{ t("placeOrder") }}
            </Button>
          </CardContent>
        </Card>

        <div
          v-if="decisionResult && detailTab === 'detail'"
          class="rounded-xl border border-neutral-200 bg-white p-4"
        >
          <div class="flex flex-wrap items-center gap-2">
            <Badge :class="statusBadgeClass(detailItem.status)">
              {{ labelStatus(detailItem.status) }}
            </Badge>
            <p class="text-sm text-neutral-600">
              {{
                t("decidedAt").replace(
                  "{when}",
                  formatLocaleDateTime(
                    detailItem.status_updated_at || decisionResult.decidedAt,
                    locale,
                  ) || "—",
                )
              }}
            </p>
          </div>
          <Button
            ref="backToListBtn"
            variant="outline"
            class="mt-3 h-11"
            @click="backFromDetail"
          >
            {{ t("backToPurchaseList") }}
          </Button>
        </div>

        <div
          v-if="showDecisionBar"
          class="sticky -bottom-4 z-20 -mx-4 -mb-4 border-t border-neutral-200 bg-white px-4 py-3 @min-[56rem]:hidden md:-bottom-6 md:-mx-6 md:-mb-6"
        >
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p class="min-w-0 font-mono text-sm font-medium text-neutral-900">
              {{ detailItem.po_code }}
              <span class="font-sans font-normal text-neutral-600">
                · {{ itemCountLabel(detailItem.items?.length || detailItem.item_count || 0) }}
              </span>
            </p>
            <div class="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
              <Button
                variant="outline"
                class="h-11 min-h-11 border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800"
                :disabled="deciding"
                @click="openDecision('rejected', $event)"
              >
                {{ t("rejectPurchase") }}
              </Button>
              <Button
                variant="success"
                class="h-11 min-h-11"
                :disabled="deciding"
                @click="openDecision('approved', $event)"
              >
                {{ t("approvePurchase") }}
              </Button>
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- Perbarui status PO -->
    <Dialog
      :open="showStatusModal"
      :title="t('updateStatus')"
      :description="detailItem?.po_code || ''"
      class="max-w-xl"
      actions-class="grid w-full grid-cols-2 gap-2"
      @update:open="onStatusModalOpen"
    >
      <div v-if="detailItem" class="space-y-4">
        <div>
          <div class="inline-flex w-full rounded-lg bg-neutral-100 p-1">
            <button
              type="button"
              :class="
                cn(
                  'flex-1 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  detailStatusScope === 'order'
                    ? 'bg-white text-neutral-900 shadow-sm'
                    : 'text-neutral-500 hover:text-neutral-800',
                )
              "
              @click="detailStatusScope = 'order'"
            >
              {{ t("statusScopeOrder") }}
            </button>
            <button
              type="button"
              :class="
                cn(
                  'flex-1 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  detailStatusScope === 'items'
                    ? 'bg-white text-neutral-900 shadow-sm'
                    : 'text-neutral-500 hover:text-neutral-800',
                )
              "
              @click="detailStatusScope = 'items'"
            >
              {{ t("statusScopeItems") }}
            </button>
          </div>
          <p class="mt-2 text-xs text-neutral-500">{{ t("statusScopeHint") }}</p>
        </div>

        <template v-if="detailStatusScope === 'order'">
          <div class="space-y-2">
            <Label>{{ t("purchasingStatus") }}</Label>
            <Select
              :model-value="detailStatus"
              :items="orderStatusChoices"
              @update:model-value="(v) => (detailStatus = v)"
            >
              <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem
                    v-for="item in orderStatusChoices"
                    :key="item.value"
                    :value="item.value"
                  >
                    {{ item.label }}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div v-if="detailStatus === 'received'" class="space-y-3">
            <div class="space-y-2">
              <Label>{{ t("receivedNote") }}</Label>
              <Input v-model="detailReceivedNote" class="h-11" />
            </div>
            <div class="space-y-2">
              <Label>{{ t("receivedProof") }}</Label>
              <UploadImage
                v-model="detailReceivedProofFile"
                :existing-images="detailExistingReceivedProof"
                @existing-removed="detailExistingReceivedProof = []"
              />
            </div>
          </div>
        </template>

        <template v-else>
          <div class="flex justify-end">
            <Button
              type="button"
              variant="outline"
              class="h-9"
              @click="applyDetailStatusToAllItems"
            >
              {{ t("applyStatusToAll") }}
            </Button>
          </div>
          <div
            v-for="row in detailItemStatuses"
            :key="row.id"
            class="space-y-3 rounded-lg border border-neutral-200 bg-neutral-50/60 p-3"
          >
            <div class="line-clamp-2 text-sm font-medium">
              {{ displayLocalized(row.item_name) }}
            </div>
            <div class="grid gap-3 sm:grid-cols-2">
              <div class="space-y-2">
                <Label>{{ t("purchasingStatus") }}</Label>
                <Select
                  :model-value="row.status"
                  :items="choicesForItem(row)"
                  @update:model-value="(v) => (row.status = v)"
                >
                  <SelectTrigger class="h-11"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem
                        v-for="opt in choicesForItem(row)"
                        :key="opt.value"
                        :value="opt.value"
                      >
                        {{ opt.label }}
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              <div class="space-y-2">
                <Label>{{ t("supplier") }}</Label>
                <Input v-model="row.supplier" class="h-11" />
              </div>
            </div>
            <div v-if="row.status === 'received'" class="space-y-3">
              <div class="space-y-2">
                <Label>{{ t("receivedNote") }}</Label>
                <Input v-model="row.received_note" class="h-11" />
              </div>
              <div class="space-y-2">
                <Label>{{ t("receivedProof") }}</Label>
                <UploadImage
                  v-model="row.receivedProofFile"
                  :existing-images="row.existingReceivedProof"
                  @existing-removed="
                    () => {
                      row.existingReceivedProof = [];
                      row.received_proof_image = null;
                    }
                  "
                />
              </div>
            </div>
          </div>
        </template>
      </div>

      <template #actions>
        <Button
          variant="outline"
          class="h-11 w-full"
          :disabled="savingDetailStatus"
          @click="backFromStatusEdit"
        >
          {{ t("back") }}
        </Button>
        <Button
          class="h-11 w-full"
          :loading="savingDetailStatus"
          @click="saveDetailStatus"
        >
          {{ t("updateStatus") }}
        </Button>
      </template>
    </Dialog>

    <Dialog
      :open="decideOpen"
      :title="decideTitle"
      class="max-w-md"
      actions-class="grid w-full grid-cols-2 gap-2"
      @update:open="(v) => (v ? (decideOpen = true) : closeDecisionDialog())"
    >
      <div class="space-y-3">
        <p class="text-sm text-neutral-700">
          {{ decideTarget?.requestor_name || detailItem?.requestor_name || "—" }}
        </p>
        <p class="text-sm text-neutral-600">
          {{ t("decisionAppliesTo").replace("{n}", String(decideLineCount)) }}
        </p>
        <div v-if="decidePendingLines.length && decidePendingLines.length !== decideLineCount">
          <p class="text-xs font-medium text-neutral-500">{{ t("decisionPendingLines") }}</p>
          <ul class="mt-1 list-disc space-y-1 pl-5 text-sm text-neutral-700">
            <li v-for="item in decidePendingLines" :key="item.id">
              {{ displayLocalized(item.item_name) || item.item_name }}
            </li>
          </ul>
        </div>
        <ul
          v-else-if="decideItemLines.length"
          class="list-disc space-y-1 pl-5 text-sm text-neutral-700"
        >
          <li v-for="item in decideItemLines" :key="item.id">
            {{ displayLocalized(item.item_name) || item.item_name }}
          </li>
        </ul>
        <div v-if="decideStatus === 'rejected'" class="space-y-2">
          <Label for="purchase-reject-reason">{{ t("rejectReason") }}</Label>
          <Textarea
            id="purchase-reject-reason"
            v-model="rejectReason"
            :rows="3"
            :disabled="deciding"
          />
          <p class="text-xs text-neutral-500">{{ t("rejectReasonHint") }}</p>
        </div>
        <p v-if="decideError" class="text-sm text-red-700" role="alert">
          {{ decideError }}
        </p>
      </div>
      <template #actions>
        <Button
          variant="outline"
          class="h-11 w-full"
          :disabled="deciding"
          @click="closeDecisionDialog"
        >
          {{ t("cancel") }}
        </Button>
        <Button
          class="h-11 w-full"
          :variant="decideStatus === 'rejected' ? 'destructive' : 'success'"
          :loading="deciding"
          :disabled="deciding"
          @click="confirmDecision"
        >
          {{
            decideStatus === "rejected"
              ? t("rejectPurchaseConfirm")
              : t("approvePurchaseConfirm")
          }}
        </Button>
      </template>
    </Dialog>

    <ConfirmDialog
      :open="showDeleteModal"
      :title="t('areYouSureDeletePurchasing')"
      @update:open="(v) => (showDeleteModal = v)"
      @confirm="confirmDelete"
    />

    <Teleport to="body">
      <div
        v-if="previewImageUrl"
        class="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4"
        @click="previewImageUrl = null"
      >
        <button
          type="button"
          class="absolute top-4 right-4 rounded-full bg-white/10 p-2 text-white"
          @click="previewImageUrl = null"
        >
          <X class="h-5 w-5" />
        </button>
        <img
          :src="previewImageUrl"
          alt=""
          class="max-h-full max-w-full rounded-lg object-contain"
          @click.stop
        />
      </div>
    </Teleport>
  </AppShell>
</template>
