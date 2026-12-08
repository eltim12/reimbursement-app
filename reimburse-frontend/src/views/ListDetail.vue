<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ArrowLeft, FileDown, FileSpreadsheet, Pencil, Plus, Trash2, X } from "@lucide/vue";
import AppShell from "@/layouts/AppShell.vue";
import UploadImage from "@/components/UploadImage.vue";
import ReceiptScanOverlay from "@/components/ReceiptScanOverlay.vue";
import Button from "@/components/ui/Button.vue";
import Card from "@/components/ui/Card.vue";
import ConfirmDialog from "@/components/ui/ConfirmDialog.vue";
import DataSkeleton from "@/components/ui/DataSkeleton.vue";
import Pagination from "@/components/ui/pagination/Pagination.vue";
import PaginationContent from "@/components/ui/pagination/PaginationContent.vue";
import PaginationEllipsis from "@/components/ui/pagination/PaginationEllipsis.vue";
import PaginationItem from "@/components/ui/pagination/PaginationItem.vue";
import PaginationLink from "@/components/ui/pagination/PaginationLink.vue";
import PaginationNext from "@/components/ui/pagination/PaginationNext.vue";
import PaginationPrevious from "@/components/ui/pagination/PaginationPrevious.vue";
import { useMinMd } from "@/composables/useMinMd";
import DatePicker from "@/components/ui/DatePicker.vue";
import Dialog from "@/components/ui/Dialog.vue";
import Field from "@/components/ui/Field.vue";
import FieldError from "@/components/ui/FieldError.vue";
import FieldLabel from "@/components/ui/FieldLabel.vue";
import Input from "@/components/ui/Input.vue";
import Label from "@/components/ui/Label.vue";
import Combobox from "@/components/ui/Combobox.vue";
import Select from "@/components/ui/Select.vue";
import SelectContent from "@/components/ui/SelectContent.vue";
import SelectGroup from "@/components/ui/SelectGroup.vue";
import SelectItem from "@/components/ui/SelectItem.vue";
import SelectTrigger from "@/components/ui/SelectTrigger.vue";
import SelectValue from "@/components/ui/SelectValue.vue";
import { useI18n } from "@/composables/useI18n";
import { useCategories } from "@/composables/useCategories";
import { useToast } from "@/composables/useToast";
import api from "@/services/api";
import {
  listPageClass,
  listScrollClass,
  listSectionClass,
  listTableScrollClass,
  scrollListPageToTop,
} from "@/utils/listViewport";
import {
  formatCurrency,
  formatLocaleDate,
  parseCurrencyAmount,
} from "@/utils/formatters";
import { exportExcel } from "@/utils/excelExport";
import { exportPDF } from "@/utils/pdfExport";
import { paginationItems } from "@/utils/pagination";

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const { showToast } = useToast();
const {
  categoryItems,
  loadCategories,
  getCategoryLabel,
  isKnownCategory,
} = useCategories();

const currentUser = computed(() => {
  try {
    return JSON.parse(localStorage.getItem("user") || "{}");
  } catch {
    return {};
  }
});
const listOwnerId = ref(null);
/** Stakeholder: always read-only. Management/superadmin: edit any in scope. Others (incl. finance): edit own lists only. */
const isReadOnly = computed(() => {
  const role = currentUser.value.role;
  if (role === "stakeholder") return true;
  if (role === "management" || role === "superadmin") return false;
  if (listOwnerId.value == null) return false;
  return Number(listOwnerId.value) !== Number(currentUser.value.id);
});
const listStatus = ref("progress");
const statusSaving = ref(false);
const isDone = computed(() => listStatus.value === "done");
const isContentLocked = computed(() => isReadOnly.value || isDone.value);
const canChangeStatus = computed(() => !isReadOnly.value);
const statusItems = computed(() => [
  { value: "progress", label: t("statusProgress") },
  { value: "done", label: t("statusDone") },
]);

const currencyItems = computed(() => [
  { label: "IDR", value: "IDR" },
  { label: "RMB", value: "RMB" },
]);

const ENTRY_PAGE_SIZE = 20;
const entryPage = ref(1);
const desktopList = useMinMd();
const loading = ref(false);
const listError = ref("");
const saving = ref(false);
const parsingReceipt = ref(false);
const exporting = ref(false);
const exportingExcel = ref(false);
const showNameModal = ref(false);
const showEntryModal = ref(false);
const showDeleteEntryModal = ref(false);
const showSimilarEntryModal = ref(false);
const similarEntryDescription = ref("");
const pendingDeleteIndex = ref(null);
const deletingEntry = ref(false);
const editingEntryId = ref(null);
const existingProofUrl = ref(null);
let similarEntryResolver = null;
const previewImageUrl = ref(null);
const newUserName = ref("");
const savingName = ref(false);
const currentListId = ref(null);
const currentListName = ref("");
const listOwnerName = ref("");
const listOwnerEmail = ref("");
const entries = ref([]);
const total = ref(0);
const entryPageCount = computed(() =>
  Math.max(1, Math.ceil(entries.value.length / ENTRY_PAGE_SIZE) || 1),
);
const visibleEntryPage = computed(() =>
  Math.min(entryPage.value, entryPageCount.value),
);
const pagedEntries = computed(() => {
  const start = (visibleEntryPage.value - 1) * ENTRY_PAGE_SIZE;
  return entries.value.slice(start, start + ENTRY_PAGE_SIZE).map((entry, offset) => ({
    entry,
    index: start + offset,
    number: start + offset + 1,
  }));
});
const formatEntryDate = (value) => formatLocaleDate(value, locale.value);
const entryPageItems = computed(() =>
  paginationItems(visibleEntryPage.value, entryPageCount.value),
);
const entryRangeLabel = computed(() => {
  const count = entries.value.length;
  const start = count === 0 ? 0 : (visibleEntryPage.value - 1) * ENTRY_PAGE_SIZE + 1;
  const end = count === 0 ? 0 : Math.min(count, visibleEntryPage.value * ENTRY_PAGE_SIZE);
  return t("listsRange")
    .replaceAll("{start}", String(start))
    .replaceAll("{end}", String(end))
    .replaceAll("{total}", String(count));
});
const showEntryPage = (next) => {
  const pageNumber = Math.min(entryPageCount.value, Math.max(1, next));
  if (pageNumber === entryPage.value) return;
  entryPage.value = pageNumber;
  scrollListPageToTop();
};
const showEntryOnPage = (match) => {
  const index = entries.value.findIndex(match);
  if (index < 0) return;
  entryPage.value = Math.floor(index / ENTRY_PAGE_SIZE) + 1;
  scrollListPageToTop();
};

const emptyEntryForm = () => ({
  date: "",
  category: "",
  note: "",
  amount: "",
  currency: "IDR",
  proof: null,
});

const entryForm = ref(emptyEntryForm());

const emptyEntryErrors = () => ({
  date: "",
  category: "",
  note: "",
  amount: "",
});

const entryErrors = ref(emptyEntryErrors());

const clearEntryErrors = () => {
  entryErrors.value = emptyEntryErrors();
};

const clearEntryError = (field) => {
  if (!entryErrors.value[field]) return;
  entryErrors.value[field] = "";
  // Clear highlight-only duplicate markers on sibling fields.
  for (const f of ["date", "category", "note", "amount"]) {
    if (entryErrors.value[f] === " ") entryErrors.value[f] = "";
  }
};

const openEntryModal = () => {
  if (isContentLocked.value) return;
  editingEntryId.value = null;
  existingProofUrl.value = null;
  entryForm.value = emptyEntryForm();
  clearEntryErrors();
  showEntryModal.value = true;
};

const openEditEntry = (entry) => {
  if (isContentLocked.value || !entry?.id) return;
  editingEntryId.value = entry.id;
  existingProofUrl.value = getProofUrl(entry.Proof);
  const currency = entry.Currency || "IDR";
  const amountNum = Number(entry.Amount) || 0;
  entryForm.value = {
    date: entry.Date || "",
    category: entry.Category || "",
    note: entry.Note || "",
    amount:
      currency === "IDR"
        ? String(Math.round(amountNum)).replace(/\B(?=(\d{3})+(?!\d))/g, ".")
        : String(amountNum),
    currency,
    proof: null,
  };
  clearEntryErrors();
  showEntryModal.value = true;
};

const closeEntryModal = () => {
  showEntryModal.value = false;
  editingEntryId.value = null;
  existingProofUrl.value = null;
  entryForm.value = emptyEntryForm();
  clearEntryErrors();
  parsingReceipt.value = false;
};

const formatAmountForCurrency = (amount, currency) => {
  const n = Number(amount);
  if (!Number.isFinite(n)) return "";
  if (currency === "IDR") {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }
  return String(n);
};

const applyOcrFields = (fields) => {
  if (!fields) return;
  // Only fill empty fields — never overwrite user input.
  if (!entryForm.value.date && fields.date) {
    entryForm.value.date = fields.date;
  }
  if (
    !entryForm.value.category?.trim() &&
    fields.category &&
    isKnownCategory(fields.category)
  ) {
    entryForm.value.category = fields.category;
  }
  if (!entryForm.value.note?.trim() && fields.note) {
    entryForm.value.note = fields.note;
  }
  if (!entryForm.value.amount?.trim()) {
    if (fields.currency === "RMB" || fields.currency === "IDR") {
      entryForm.value.currency = fields.currency;
    }
    if (fields.amount != null && Number(fields.amount) > 0) {
      entryForm.value.amount = formatAmountForCurrency(
        fields.amount,
        entryForm.value.currency,
      );
    }
  }
  clearEntryErrors();
};

const formHasUserInput = () => {
  const f = entryForm.value;
  return Boolean(
    String(f.date || "").trim() ||
      String(f.category || "").trim() ||
      String(f.note || "").trim() ||
      String(f.amount || "").trim(),
  );
};

const handleProofAdded = async (fileObj) => {
  const file = fileObj?.file;
  if (!file || !(file instanceof File)) return;

  // Autorecognize only when the form is still empty.
  if (formHasUserInput()) return;

  try {
    parsingReceipt.value = true;
    const response = await api.parseReceipt(file);
    // Re-check: user may have typed while OCR was running.
    if (formHasUserInput()) return;
    if (response.success && response.fields) {
      applyOcrFields(response.fields);
      const filled = [
        response.confidence?.date && "date",
        response.confidence?.amount && "amount",
        response.confidence?.note && "note",
        response.confidence?.category && "category",
      ].filter(Boolean);
      if (filled.length) {
        showToast(t("receiptParsed"), "success");
      } else {
        showToast(t("receiptParsedEmpty"), "warning");
      }
    }
  } catch (error) {
    console.error("OCR failed:", error);
    showToast(
      error.response?.data?.error || t("receiptParseFailed"),
      "warning",
    );
  } finally {
    parsingReceipt.value = false;
  }
};

const handleExistingProofRemoved = () => {
  existingProofUrl.value = null;
};

const currencyTotals = computed(() => {
  const totals = { IDR: 0, RMB: 0 };
  entries.value.forEach((entry) => {
    const curr = entry.Currency || "IDR";
    const amt = entry.Amount || 0;
    if (!totals[curr]) totals[curr] = 0;
    totals[curr] += amt;
  });
  return totals;
});

const getProofUrl = (proof) => {
  if (!proof) return null;

  const baseUrl = import.meta.env.VITE_API_BASE_URL
    ? import.meta.env.VITE_API_BASE_URL.replace(/\/api\/?$/, "")
    : "https://reimburse-api.trimind.studio";

  if (typeof proof === "object" && proof !== null) {
    if (proof.url) {
      if (proof.url.startsWith("http")) return proof.url;
      return `${baseUrl}${proof.url.startsWith("/") ? proof.url : "/" + proof.url}`;
    }
    return proof.base64 || null;
  }

  if (typeof proof === "string") {
    if (proof.startsWith("data:image") || proof.startsWith("http")) return proof;
    return `${baseUrl}${proof.startsWith("/") ? proof : "/" + proof}`;
  }

  return null;
};

const openProofPreview = (proof) => {
  const url = getProofUrl(proof);
  if (url) previewImageUrl.value = url;
};

const formatAmountInput = (value) => {
  clearEntryError("amount");
  const currency = entryForm.value.currency;

  if (currency === "IDR") {
    const cleaned = String(value).replace(/[^\d]/g, "");
    const numeric = parseInt(cleaned, 10);
    entryForm.value.amount = !isNaN(numeric)
      ? numeric.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")
      : "";
  } else {
    const cleaned = String(value).replace(/[^\d.]/g, "");
    const parts = cleaned.split(".");
    entryForm.value.amount =
      parts.length > 2 ? parts[0] + "." + parts.slice(1).join("") : cleaned;
  }
};

const handleCurrencyChange = (value) => {
  entryForm.value.currency = value;
  entryForm.value.amount = "";
  clearEntryError("amount");
};

const loadList = async (id) => {
  if (!id) return;

  try {
    loading.value = true;
    listError.value = "";
    const response = await api.getList(id);
    if (response.success) {
      const list = response.list;
      currentListId.value = list.id;
      currentListName.value = list.name;
      listOwnerId.value = list.userId ?? null;
      listOwnerName.value = list.ownerName || "";
      listOwnerEmail.value = list.ownerEmail || "";
      listStatus.value = list.status === "done" ? "done" : "progress";
      entries.value = (list.entries || []).sort(
        (a, b) => new Date(a.Date) - new Date(b.Date),
      );
      entryPage.value = 1;
      total.value = list.total || 0;
    } else {
      listError.value = t("failedToLoadList");
      showToast(t("failedToLoadList"), "error");
    }
  } catch {
    showToast(t("failedToLoadList"), "error");
    router.push("/");
  } finally {
    loading.value = false;
  }
};

const normalizeNote = (note) => String(note || "").trim().toLowerCase();

const sameAmount = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

const fillTemplate = (template, values) =>
  String(template || "").replace(/\{(\w+)\}/g, (_, key) =>
    values[key] != null ? String(values[key]) : "",
  );

const formatDuplicateRefs = (matches) =>
  (matches || [])
    .map((row) => {
      const listName = String(row.listName || "").trim();
      return fillTemplate(
        listName ? t("duplicateEntryRef") : t("duplicateEntryRefNoName"),
        {
          listId: row.listId,
          entryNumber: row.entryNumber,
          listName: listName || "—",
        },
      );
    })
    .join("\n");

const askSimilarEntryContinue = (description) =>
  new Promise((resolve) => {
    similarEntryDescription.value = description || t("similarEntryWarning");
    similarEntryResolver = resolve;
    showSimilarEntryModal.value = true;
  });

const resolveSimilarEntry = (continueAdd) => {
  showSimilarEntryModal.value = false;
  similarEntryDescription.value = "";
  if (similarEntryResolver) {
    similarEntryResolver(continueAdd);
    similarEntryResolver = null;
  }
};

const saveEntry = async () => {
  if (isContentLocked.value) return;

  if (!currentListId.value) {
    showToast(t("pleaseCreateOrLoadList"), "error");
    return;
  }

  clearEntryErrors();

  if (!entryForm.value.date) {
    entryErrors.value.date = t("pleaseSelectDate");
    return;
  }

  if (!entryForm.value.category?.trim() || !isKnownCategory(entryForm.value.category)) {
    entryErrors.value.category = t("pleaseSelectCategory");
    return;
  }

  const amount = parseCurrencyAmount(
    entryForm.value.amount,
    entryForm.value.currency,
  );
  if (isNaN(amount) || amount <= 0) {
    entryErrors.value.amount = t("pleaseEnterValidAmount");
    return;
  }

  const date = entryForm.value.date;
  const category = entryForm.value.category;
  const editingId = editingEntryId.value;

  try {
    const duplicateCheck = await api.checkEntryDuplicate({
      date,
      amount,
      category,
      note: entryForm.value.note,
      excludeId: editingId || undefined,
    });
    const exactMatches = duplicateCheck?.exact || [];
    const similarMatches = duplicateCheck?.similar || [];
    if (exactMatches.length) {
      const msg = fillTemplate(t("duplicateEntryBlockedDetail"), {
        details: formatDuplicateRefs(exactMatches),
      });
      entryErrors.value.date = msg;
      // Highlight related fields (invalid chrome only; message stays on date).
      entryErrors.value.category = " ";
      entryErrors.value.note = " ";
      entryErrors.value.amount = " ";
      return;
    }
    if (similarMatches.length) {
      const continueAdd = await askSimilarEntryContinue(
        fillTemplate(t("similarEntryWarningDetail"), {
          details: formatDuplicateRefs(similarMatches),
        }),
      );
      if (!continueAdd) return;
    }
  } catch (error) {
    console.error("Duplicate check failed", error);
    showToast(
      error.response?.data?.error || t("failedToAddEntry"),
      "error",
    );
    return;
  }

  const previousEntries = [...entries.value];
  const previousTotal = total.value;

  try {
    saving.value = true;
    let proofUrl = existingProofUrl.value
      ? entries.value.find((e) => e.id === editingId)?.Proof?.url || null
      : null;

    // Prefer existing entry proof url when editing and no new file
    if (editingId && existingProofUrl.value) {
      const current = entries.value.find((e) => e.id === editingId);
      proofUrl = current?.Proof?.url || null;
    }
    if (!existingProofUrl.value && !entryForm.value.proof) {
      proofUrl = null;
    }

    const proofFile = entryForm.value.proof;
    if (proofFile && proofFile instanceof File) {
      try {
        const uploadResponse = await api.uploadImage(proofFile);
        if (uploadResponse.success) proofUrl = uploadResponse.url;
      } catch {
        showToast(t("failedToUploadImage"), "warning");
      }
    }

    if (editingId) {
      const response = await api.updateEntry(editingId, {
        Date: date,
        Category: category,
        Note: entryForm.value.note,
        Amount: amount,
        Proof: proofUrl ? { url: proofUrl } : null,
      });
      if (!response.success) throw new Error("failed");

      const idx = entries.value.findIndex((e) => e.id === editingId);
      if (idx >= 0) {
        entries.value[idx] = {
          ...entries.value[idx],
          ...response.entry,
          Currency: entryForm.value.currency,
        };
      }
      if (response.listTotal != null) total.value = response.listTotal;
      entries.value.sort((a, b) => new Date(a.Date) - new Date(b.Date));
      showEntryOnPage((entry) => entry.id === editingId);
      showToast(t("entryUpdated"), "success");
    } else {
      const newEntry = {
        Date: date,
        Category: category,
        Note: entryForm.value.note,
        Amount: amount,
        Currency: entryForm.value.currency,
        Proof: proofUrl ? { url: proofUrl } : null,
      };

      entries.value.push(newEntry);
      entries.value.sort((a, b) => new Date(a.Date) - new Date(b.Date));
      total.value += amount;

      await api.updateList(currentListId.value, {
        entries: entries.value,
        total: total.value,
      });

      try {
        const res = await api.getList(currentListId.value);
        if (res.success) {
          entries.value = res.list.entries.sort(
            (a, b) => new Date(a.Date) - new Date(b.Date),
          );
          total.value = res.list.total || total.value;
          showEntryOnPage(
            (entry) =>
              entry.Date === date &&
              entry.Category === category &&
              sameAmount(entry.Amount, amount) &&
              normalizeNote(entry.Note) === normalizeNote(entryForm.value.note),
          );
        }
      } catch (e) {
        console.error("Failed to sync entries after adding", e);
      }

      showToast(t("entryAdded"), "success");
    }

    closeEntryModal();
  } catch (error) {
    entries.value = previousEntries;
    total.value = previousTotal;
    console.error("Error saving entry:", error);
    showToast(
      error.response?.data?.error ||
        (editingId ? t("failedToUpdateEntry") : t("failedToAddEntry")),
      "error",
    );
  } finally {
    saving.value = false;
  }
};

const deleteEntryDetails = computed(() => {
  if (pendingDeleteIndex.value == null) return null;
  const entry = entries.value[pendingDeleteIndex.value];
  if (!entry) return null;
  const currency = entry.Currency || "IDR";
  return {
    date: formatEntryDate(entry.Date),
    category: entry.Category,
    amount: formatCurrency(entry.Amount, currency),
  };
});

const updateListStatus = async (value) => {
  if (!canChangeStatus.value || !currentListId.value || !value || value === listStatus.value) return;
  statusSaving.value = true;
  try {
    const response = await api.updateList(currentListId.value, { status: value });
    if (!response.success) throw new Error("failed");
    listStatus.value = value;
  } catch {
    showToast(t("failedToUpdateStatus"), "error");
  } finally {
    statusSaving.value = false;
  }
};

const requestDeleteEntry = (index) => {
  if (isContentLocked.value) return;
  pendingDeleteIndex.value = index;
  showDeleteEntryModal.value = true;
};

const cancelDeleteEntry = () => {
  showDeleteEntryModal.value = false;
  pendingDeleteIndex.value = null;
};

const confirmDeleteEntry = async () => {
  const index = pendingDeleteIndex.value;
  if (index == null) return;

  const entry = entries.value[index];
  if (!entry) {
    cancelDeleteEntry();
    return;
  }

  try {
    deletingEntry.value = true;
    const removedAmount = entry.Amount;

    if (entry.id) {
      try {
        await api.deleteEntry(entry.id);
        entries.value.splice(index, 1);
        total.value -= removedAmount;
        if (entryPage.value > entryPageCount.value) {
          entryPage.value = entryPageCount.value;
        }
        await api.updateList(currentListId.value, { total: total.value });
        showToast(t("entryDeleted"), "success");
      } catch (error) {
        console.error("Error deleting entry from backend:", error);
        showToast(t("failedToDeleteEntry"), "error");
        return;
      }
    } else {
      entries.value.splice(index, 1);
      total.value -= removedAmount;
      await api.updateList(currentListId.value, {
        entries: entries.value,
        total: total.value,
      });

      try {
        const res = await api.getList(currentListId.value);
        if (res.success) {
          entries.value = res.list.entries.sort(
            (a, b) => new Date(a.Date) - new Date(b.Date),
          );
        }
      } catch (e) {
        console.error("Failed to sync entries after delete", e);
      }

      showToast(t("entryDeleted"), "success");
    }

    if (entryPage.value > entryPageCount.value) {
      entryPage.value = entryPageCount.value;
    }
    cancelDeleteEntry();
  } catch (error) {
    console.error("Error deleting entry:", error);
    showToast(t("failedToDeleteEntry"), "error");
  } finally {
    deletingEntry.value = false;
  }
};

const handleExportPDF = async () => {
  const user = JSON.parse(localStorage.getItem("user") || "{}");
  const userName = user.name || "";
  if (!userName.trim()) {
    showNameModal.value = true;
    return;
  }
  await executeExport(userName);
};

const submitNameAndExport = async () => {
  if (!newUserName.value.trim()) return;
  savingName.value = true;
  try {
    const response = await api.updateUserName(newUserName.value.trim());
    if (response.success) {
      const user = JSON.parse(localStorage.getItem("user") || "{}");
      user.name = response.name;
      localStorage.setItem("user", JSON.stringify(user));
      showNameModal.value = false;
      await executeExport(response.name);
    }
  } catch (err) {
    console.error("Error updating name:", err);
    showToast("Failed to update name", "error");
  } finally {
    savingName.value = false;
  }
};

const executeExport = async (userName) => {
  try {
    exporting.value = true;
    await exportPDF(
      currentListName.value,
      entries.value,
      total.value,
      userName,
      currentListId.value,
    );
    showToast(t("pdfExported"), "success");
  } catch {
    showToast(t("pdfExportFailed"), "error");
  } finally {
    exporting.value = false;
  }
};

const handleExportExcel = async () => {
  try {
    exportingExcel.value = true;
    const user = JSON.parse(localStorage.getItem("user") || "{}");
    await exportExcel(currentListName.value, entries.value, {
      userName: listOwnerName.value || user.name || "",
      userEmail: listOwnerEmail.value || user.email || "",
      listId: currentListId.value,
    });
    showToast(t("excelExported"), "success");
  } catch (error) {
    console.error("Excel export failed:", error);
    showToast(t("excelExportFailed"), "error");
  } finally {
    exportingExcel.value = false;
  }
};

watch(
  () => route.params.id,
  (id) => loadList(id),
  { immediate: false },
);

onMounted(async () => {
  await loadCategories();
  await loadList(route.params.id);
});
</script>

<template>
  <AppShell>
    <div :class="[listPageClass, isDone ? 'rounded-xl bg-green-50' : '']">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div class="space-y-2">
          <button
            type="button"
            class="inline-flex items-center gap-1 text-sm text-neutral-500 transition-[transform,color] duration-150 ease-out hover:text-neutral-900 active:scale-[0.97]"
            @click="router.push('/')"
          >
            <ArrowLeft class="h-4 w-4" />
            {{ t("backToLists") }}
          </button>
          <div>
            <h1 class="text-2xl font-semibold tracking-tight text-neutral-900">
              {{ currentListName || "—" }}
            </h1>
            <p class="font-mono text-sm text-neutral-500">
              #{{ currentListId || route.params.id }}
            </p>
          </div>
          <div class="max-w-xs space-y-2">
            <Label>{{ t("status") }}</Label>
            <Select
              v-if="canChangeStatus"
              :model-value="listStatus"
              :items="statusItems"
              :disabled="statusSaving"
              @update:model-value="updateListStatus"
            >
              <SelectTrigger class="h-11">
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
            <p
              v-else
              class="inline-flex h-11 items-center rounded-full px-3 text-sm font-medium"
              :class="isDone ? 'bg-green-700 text-white' : 'bg-neutral-100 text-neutral-700'"
            >
              {{ isDone ? t("statusDone") : t("statusProgress") }}
            </p>
            <p v-if="isDone" class="text-sm text-green-800">{{ t("listViewOnly") }}</p>
          </div>
        </div>
        <div class="flex w-full flex-col gap-2 sm:w-auto sm:min-w-[280px]">
          <div class="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              class="h-10 w-full"
              :loading="exporting"
              :disabled="exportingExcel"
              @click="handleExportPDF"
            >
              <FileDown v-if="!exporting" class="h-4 w-4" />
              {{ t("exportPDF") }}
            </Button>
            <Button
              variant="outline"
              class="h-10 w-full"
              :loading="exportingExcel"
              :disabled="exporting"
              @click="handleExportExcel"
            >
              <FileSpreadsheet v-if="!exportingExcel" class="h-4 w-4" />
              {{ t("exportExcel") }}
            </Button>
          </div>
          <Button
            v-if="!isContentLocked"
            class="h-10 w-full"
            @click="openEntryModal"
          >
            <Plus class="h-4 w-4" />
            {{ t("addNewEntry") }}
          </Button>
        </div>
      </div>

      <div :class="listSectionClass">
        <div class="flex items-end justify-between gap-3">
          <h2 class="text-base font-medium text-neutral-900">
            {{ t("entries") }}
          </h2>
          <div class="text-right text-sm">
            <div
              v-for="(amount, currency) in currencyTotals"
              :key="currency"
              class="font-mono"
              :class="amount > 0 ? 'text-neutral-900' : 'text-neutral-400'"
            >
              {{ t("total") }} ({{ currency }}):
              {{ formatCurrency(amount, currency) }}
            </div>
          </div>
        </div>

        <div
          v-if="listError && !loading"
          role="alert"
          class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <p>{{ listError }}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="mt-2"
            @click="loadList(route.params.id)"
          >
            {{ t("retry") }}
          </Button>
        </div>

        <div v-else-if="!desktopList" :class="listScrollClass">
          <DataSkeleton v-if="loading" variant="cards" :rows="5" />
          <div
            v-else-if="entries.length === 0"
            class="rounded-xl border border-neutral-200 bg-white px-4 py-8 text-center text-sm text-neutral-500"
          >
            {{ t("noEntries") }}
          </div>
          <template v-else>
            <div
              v-for="row in pagedEntries"
              :key="row.entry.id || row.index"
              class="rounded-xl border border-neutral-200 bg-white p-4"
            >
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0 flex-1 space-y-1">
                  <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span class="font-mono text-xs text-neutral-400"
                      >#{{ row.number }}</span
                    >
                    <span class="font-medium text-neutral-900">{{
                      getCategoryLabel(row.entry.Category)
                    }}</span>
                  </div>
                  <p class="font-mono text-base font-semibold text-neutral-900">
                    {{ formatCurrency(row.entry.Amount, row.entry.Currency || "IDR") }}
                  </p>
                  <p class="text-sm text-neutral-600">
                    {{ row.entry.Note || "—" }}
                  </p>
                  <p class="font-mono text-xs text-neutral-500">
                    {{ formatEntryDate(row.entry.Date) }}
                  </p>
                </div>
                <button
                  v-if="getProofUrl(row.entry.Proof)"
                  type="button"
                  class="shrink-0 transition-transform duration-150 ease-out active:scale-[0.99]"
                  @click="openProofPreview(row.entry.Proof)"
                >
                  <img
                    :src="getProofUrl(row.entry.Proof)"
                    :alt="t('tableProof')"
                    class="size-16 rounded-lg border border-neutral-200 object-cover"
                  />
                </button>
              </div>
              <div
                v-if="!isContentLocked"
                class="mt-3 flex items-center justify-end gap-1 border-t border-neutral-100 pt-2"
              >
                <Button
                  v-if="row.entry.id"
                  variant="ghost"
                  size="icon-sm"
                  :aria-label="t('editEntry')"
                  :title="t('editEntry')"
                  @click="openEditEntry(row.entry)"
                >
                  <Pencil class="h-4 w-4" aria-hidden="true" />
                  <span class="sr-only">{{ t("editEntry") }}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  class="text-red-600 hover:bg-red-50 hover:text-red-700"
                  :aria-label="t('delete')"
                  :title="t('delete')"
                  @click="requestDeleteEntry(row.index)"
                >
                  <Trash2 class="h-4 w-4" aria-hidden="true" />
                  <span class="sr-only">{{ t("delete") }}</span>
                </Button>
              </div>
            </div>
          </template>
        </div>

        <Card
          v-if="desktopList && (!listError || loading)"
          class="overflow-hidden p-0"
        >
          <div :class="listTableScrollClass">
            <table class="w-full min-w-max text-sm">
              <thead class="border-b border-neutral-200 bg-neutral-50">
                <tr class="text-left">
                  <th class="whitespace-nowrap px-4 py-3 font-medium text-neutral-500">
                    {{ t("tableNo") }}
                  </th>
                  <th class="whitespace-nowrap px-4 py-3 font-medium text-neutral-500">
                    {{ t("tableDate") }}
                  </th>
                  <th class="whitespace-nowrap px-4 py-3 font-medium text-neutral-500">
                    {{ t("tableCategory") }}
                  </th>
                  <th class="whitespace-nowrap px-4 py-3 font-medium text-neutral-500">
                    {{ t("tableNote") }}
                  </th>
                  <th class="whitespace-nowrap px-4 py-3 font-medium text-neutral-500">
                    {{ t("tableAmount") }}
                  </th>
                  <th class="whitespace-nowrap px-4 py-3 font-medium text-neutral-500">
                    {{ t("tableProof") }}
                  </th>
                  <th
                    v-if="!isContentLocked"
                    class="whitespace-nowrap px-4 py-3 text-right font-medium text-neutral-500"
                  >
                    {{ t("tableAction") }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-if="loading">
                  <td :colspan="isContentLocked ? 6 : 7" class="p-0">
                    <DataSkeleton variant="table" :rows="6" :cols="isContentLocked ? 6 : 7" />
                  </td>
                </tr>
                <tr v-else-if="entries.length === 0">
                  <td
                    :colspan="isContentLocked ? 6 : 7"
                    class="px-4 py-8 text-center text-neutral-500"
                  >
                    {{ t("noEntries") }}
                  </td>
                </tr>
                <tr
                  v-for="row in pagedEntries"
                  :key="row.entry.id || row.index"
                  class="border-b border-neutral-100 last:border-0"
                >
                  <td class="whitespace-nowrap px-4 py-3 font-mono text-neutral-500">
                    {{ row.number }}
                  </td>
                  <td class="whitespace-nowrap px-4 py-3">{{ formatEntryDate(row.entry.Date) }}</td>
                  <td class="whitespace-nowrap px-4 py-3 font-medium">
                    {{ getCategoryLabel(row.entry.Category) }}
                  </td>
                  <td class="whitespace-nowrap px-4 py-3 text-neutral-600">
                    {{ row.entry.Note || "—" }}
                  </td>
                  <td class="whitespace-nowrap px-4 py-3 font-mono">
                    {{ formatCurrency(row.entry.Amount, row.entry.Currency || "IDR") }}
                  </td>
                  <td class="whitespace-nowrap px-4 py-3">
                    <button
                      v-if="getProofUrl(row.entry.Proof)"
                      type="button"
                      class="block transition-transform duration-150 ease-out active:scale-[0.99]"
                      @click="openProofPreview(row.entry.Proof)"
                    >
                      <img
                        :src="getProofUrl(row.entry.Proof)"
                        :alt="t('tableProof')"
                        class="max-h-24 max-w-[120px] rounded-lg border border-neutral-200 object-cover transition-opacity hover:opacity-80"
                      />
                    </button>
                    <span v-else class="text-neutral-400">—</span>
                  </td>
                  <td
                    v-if="!isContentLocked"
                    class="whitespace-nowrap px-4 py-3 text-right"
                  >
                    <div class="inline-flex gap-1">
                      <Button
                        v-if="row.entry.id"
                        variant="ghost"
                        size="icon-sm"
                        :aria-label="t('editEntry')"
                        :title="t('editEntry')"
                        @click="openEditEntry(row.entry)"
                      >
                        <Pencil class="h-4 w-4" aria-hidden="true" />
                        <span class="sr-only">{{ t("editEntry") }}</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        class="text-red-600 hover:bg-red-50 hover:text-red-700"
                        :aria-label="t('delete')"
                        :title="t('delete')"
                        @click="requestDeleteEntry(row.index)"
                      >
                        <Trash2 class="h-4 w-4" aria-hidden="true" />
                        <span class="sr-only">{{ t("delete") }}</span>
                      </Button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
        <div
          v-if="!loading && !listError"
          class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p class="text-sm text-neutral-500" role="status">{{ entryRangeLabel }}</p>
          <Pagination class="mx-0 w-auto justify-end" :label="t('entriesPagination')">
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious
                  :disabled="visibleEntryPage <= 1"
                  :label="t('previous')"
                  @click="showEntryPage(visibleEntryPage - 1)"
                />
              </PaginationItem>
              <PaginationItem
                v-for="(item, index) in entryPageItems"
                :key="`${item.type}-${item.value ?? index}`"
              >
                <PaginationLink
                  v-if="item.type === 'page'"
                  :is-active="item.value === visibleEntryPage"
                  @click="showEntryPage(item.value)"
                >
                  {{ item.value }}
                </PaginationLink>
                <PaginationEllipsis v-else :label="t('paginationMore')" />
              </PaginationItem>
              <PaginationItem>
                <PaginationNext
                  :disabled="visibleEntryPage >= entryPageCount"
                  :label="t('next')"
                  @click="showEntryPage(visibleEntryPage + 1)"
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </div>
      </div>
    </div>

    <Dialog
      :open="showEntryModal"
      :title="editingEntryId ? t('editEntry') : t('addNewEntry')"
      class="max-w-2xl"
      actions-class="grid w-full grid-cols-2 gap-2"
      @update:open="(v) => (v ? null : closeEntryModal())"
    >
      <form id="entry-form" class="space-y-4" @submit.prevent="saveEntry">
        <div class="grid gap-4 sm:grid-cols-2">
          <Field
            class="sm:col-span-2"
            :invalid="!!entryErrors.date"
          >
            <FieldLabel for="entry-date">{{ t("date") }}</FieldLabel>
            <DatePicker
              id="entry-date"
              :model-value="entryForm.date"
              :placeholder="t('pickDate')"
              :invalid="!!entryErrors.date"
              required
              @update:model-value="
                (v) => {
                  entryForm.date = v;
                  clearEntryError('date');
                }
              "
            />
            <FieldError v-if="entryErrors.date?.trim()">
              {{ entryErrors.date }}
            </FieldError>
          </Field>
          <Field
            class="sm:col-span-2"
            :invalid="!!entryErrors.category"
          >
            <FieldLabel for="entry-category">{{ t("category") }}</FieldLabel>
            <Combobox
              id="entry-category"
              :model-value="entryForm.category"
              :items="categoryItems"
              :placeholder="t('selectCategory')"
              :search-placeholder="t('searchCategory')"
              :empty-text="t('noCategoryResults')"
              :invalid="!!entryErrors.category"
              show-clear
              @update:model-value="
                (v) => {
                  entryForm.category = v;
                  clearEntryError('category');
                }
              "
            />
            <FieldError v-if="entryErrors.category?.trim()">
              {{ entryErrors.category }}
            </FieldError>
          </Field>
          <Field
            class="sm:col-span-2"
            :invalid="!!entryErrors.note"
          >
            <FieldLabel for="note">
              {{ t("note") }}
              <span class="font-normal text-neutral-400"
                >({{ t("notePlaceholder") }})</span
              >
            </FieldLabel>
            <div class="relative">
              <Input
                id="note"
                class="pr-10"
                :model-value="entryForm.note"
                :placeholder="t('notePlaceholder')"
                :invalid="!!entryErrors.note"
                @update:model-value="
                  (v) => {
                    entryForm.note = v;
                    clearEntryError('note');
                  }
                "
              />
              <button
                v-if="entryForm.note"
                type="button"
                class="absolute top-1/2 right-2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
                :aria-label="t('clear')"
                @click="
                  () => {
                    entryForm.note = '';
                    clearEntryError('note');
                  }
                "
              >
                <X class="size-3.5" />
              </button>
            </div>
            <FieldError v-if="entryErrors.note?.trim()">
              {{ entryErrors.note }}
            </FieldError>
          </Field>
          <Field>
            <FieldLabel for="entry-currency">{{ t("currency") }}</FieldLabel>
            <Select
              :model-value="entryForm.currency"
              :items="currencyItems"
              :placeholder="t('currency')"
              @update:model-value="handleCurrencyChange"
            >
              <SelectTrigger id="entry-currency">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem
                    v-for="item in currencyItems"
                    :key="item.value"
                    :value="item.value"
                  >
                    {{ item.label }}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field :invalid="!!entryErrors.amount">
            <FieldLabel for="amount">{{ t("amount") }}</FieldLabel>
            <div class="relative">
              <span
                class="pointer-events-none absolute top-1/2 left-3 z-10 -translate-y-1/2 text-sm text-neutral-400"
              >
                {{ entryForm.currency === "IDR" ? "Rp" : "¥" }}
              </span>
              <Input
                id="amount"
                :model-value="entryForm.amount"
                class="pl-9"
                inputmode="decimal"
                required
                :invalid="!!entryErrors.amount"
                @update:model-value="formatAmountInput"
              />
            </div>
            <FieldError v-if="entryErrors.amount?.trim()">
              {{ entryErrors.amount }}
            </FieldError>
          </Field>
          <div class="min-w-0 space-y-2 sm:col-span-2">
            <Label>{{ t("tableProof") }}</Label>
            <p class="text-xs text-neutral-500">{{ t("receiptOcrHint") }}</p>
            <ReceiptScanOverlay :active="parsingReceipt" />
            <div :class="parsingReceipt ? 'hidden' : ''">
              <UploadImage
                v-model="entryForm.proof"
                :multiple="false"
                :hint="t('selectImage')"
                accept="image/*"
                :show-existing="!!existingProofUrl && !entryForm.proof"
                :existing-images="
                  existingProofUrl ? [{ url: existingProofUrl }] : []
                "
                @file-added="handleProofAdded"
                @existing-removed="handleExistingProofRemoved"
              />
            </div>
          </div>
        </div>
      </form>
      <template #actions>
        <Button
          variant="outline"
          type="button"
          class="h-11 w-full"
          @click="closeEntryModal"
        >
          {{ t("cancel") }}
        </Button>
        <Button
          type="submit"
          form="entry-form"
          class="h-11 w-full"
          :loading="saving || parsingReceipt"
        >
          {{ editingEntryId ? t("saveEntry") : t("addEntry") }}
        </Button>
      </template>
    </Dialog>

    <ConfirmDialog
      :open="showDeleteEntryModal"
      :title="t('areYouSureDeleteEntry')"
      :loading="deletingEntry"
      @update:open="(v) => !v && cancelDeleteEntry()"
      @confirm="confirmDeleteEntry"
      @cancel="cancelDeleteEntry"
    >
      <div v-if="deleteEntryDetails" class="space-y-2 text-sm">
        <div class="flex justify-between gap-4">
          <span class="text-neutral-500">{{ t("date") }}</span>
          <span class="font-medium">{{ deleteEntryDetails.date }}</span>
        </div>
        <div class="flex justify-between gap-4">
          <span class="text-neutral-500">{{ t("category") }}</span>
          <span class="font-medium">{{
            getCategoryLabel(deleteEntryDetails.category)
          }}</span>
        </div>
        <div class="flex justify-between gap-4">
          <span class="text-neutral-500">{{ t("amount") }}</span>
          <span class="font-mono font-medium">{{
            deleteEntryDetails.amount
          }}</span>
        </div>
      </div>
    </ConfirmDialog>

    <ConfirmDialog
      :open="showSimilarEntryModal"
      :title="t('similarEntryTitle')"
      :description="similarEntryDescription || t('similarEntryWarning')"
      :confirm-label="t('continueAnyway')"
      :cancel-label="t('cancel')"
      @update:open="(v) => !v && resolveSimilarEntry(false)"
      @confirm="resolveSimilarEntry(true)"
      @cancel="resolveSimilarEntry(false)"
    />

    <Dialog
      :open="showNameModal"
      :title="t('fillNameTitle')"
      @update:open="showNameModal = $event"
    >
      <div class="space-y-2">
        <Label for="user-name">{{ t("name") }}</Label>
        <Input
          id="user-name"
          v-model="newUserName"
          :placeholder="t('fillNamePlaceholder')"
        />
      </div>
      <template #actions>
        <Button variant="outline" @click="showNameModal = false">
          {{ t("cancel") }}
        </Button>
        <Button
          :loading="savingName"
          :disabled="!newUserName.trim()"
          @click="submitNameAndExport"
        >
          {{ t("saveName") }}
        </Button>
      </template>
    </Dialog>

    <Teleport to="body">
      <div
        v-if="previewImageUrl"
        class="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4"
        @click.self="previewImageUrl = null"
      >
        <button
          type="button"
          class="absolute top-4 right-4 rounded-lg bg-white/90 p-2 text-neutral-900 transition-[transform,background-color] duration-150 ease-out hover:bg-white active:scale-[0.97]"
          @click="previewImageUrl = null"
        >
          <X class="h-5 w-5" />
        </button>
        <img
          :src="previewImageUrl"
          :alt="t('tableProof')"
          class="max-h-[90vh] max-w-full rounded-lg object-contain shadow-lg"
        />
      </div>
    </Teleport>
  </AppShell>
</template>
