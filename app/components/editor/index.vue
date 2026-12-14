<script setup lang="ts">
/* ----------------------------------------------------------------------------
// File : app\components\editor\index.vue
// ----------------------------------------------------------------------------
// Component : Editor   
// search-key-word: EditorEditor
---------------------------------------------------------------------------- */

// ----------------------------------------------------------------------------
import { useFileDialog, useLocalStorage } from "@vueuse/core";
import type { Designer } from "@pdfme/ui";
// ----------------------------------------------------------------------------
import { ObjectCopy, ObjectCompare } from "nuxt-hs-ui/utils/object";
import { Dayjs } from "nuxt-hs-ui/utils/dayjs";
import {
  type ModalControl,
  InitModalControl,
  InitModals,
} from "nuxt-hs-ui/utils/modal";
// ----------------------------------------------------------------------------
import { FileToText, FileToDataUrl } from "#shared/com/index";
// ----------------------------------------------------------------------------
import {
  GetFont,
  InitPdfTemplate,
  SetTemplateTypeSafe,
  type PdfTemplate,
  type PdfTemplateListRow,
  InitPdfTemplateMeta,
  type PdfTemplateMeta,
  InitPdfTemplateListRow,
  BuildListSchema,
  ListBaseKey,
  StableStringify,
} from "./_com";
// ----------------------------------------------------------------------------
// pdfme 本体(React/antd/pdf.js を含み数MB)は動的 import で別チャンクにする。
// 画面の初期描画をブロックせず、フォント取得と並行してダウンロードを開始する。
const loadPdfme = () =>
  Promise.all([import("@pdfme/ui"), import("@pdfme/schemas")]);
let pdfmePromise: ReturnType<typeof loadPdfme> | null = null;
const getPdfme = () => {
  if (pdfmePromise === null) {
    pdfmePromise = loadPdfme().catch((err) => {
      pdfmePromise = null;
      throw err;
    });
  }
  return pdfmePromise;
};
if (import.meta.client) {
  // セットアップ時点で先行取得（エラーは generateDesigner 側で扱う）
  getPdfme().catch(() => {});
  GetFont().catch(() => {});
}
// ----------------------------------------------------------------------------
const targetElm = ref<HTMLElement | null>(null);
// ----------------------------------------------------------------------------
const Toast = useHsToast();
// --------------------------------------------------------
const designer = shallowRef<Designer | null>(null);
const isLoading = ref(true);
const loadError = ref("");
// --------------------------------------------------------
const fileName = ref("sample");
const metaData = ref(InitPdfTemplateMeta());
const metaDiff = shallowRef(InitPdfTemplateMeta());
const templateData = ref(InitPdfTemplate());
const templateDiff = shallowRef(InitPdfTemplate());

/** データ更新の有無 */
const hasChange = computed(() => {
  return (
    !ObjectCompare(metaData.value, metaDiff.value) ||
    !ObjectCompare(templateData.value, templateDiff.value)
  );
});
const refleshTemplateData = () => {
  if (!designer.value) return;
  templateData.value = ObjectCopy(designer.value.getTemplate()) as PdfTemplate;
};
const setData = (template: PdfTemplate, meta: PdfTemplateMeta) => {
  metaData.value = ObjectCopy(meta);
  metaDiff.value = ObjectCopy(meta);
  templateData.value = ObjectCopy(template);
  templateDiff.value = ObjectCopy(template);
};

// --------------------------------------------------------
// デザイナー系

let generateSeq = 0;
/** デザイナーを生成 */
const generateDesigner = async (
  template: PdfTemplate | undefined = undefined
) => {
  const seq = ++generateSeq;
  isLoading.value = true;
  loadError.value = "";
  try {
    const [[{ Designer }, { text, barcodes, image }], font] = await Promise.all(
      [getPdfme(), GetFont()]
    );
    // 待機中に別の生成要求が来た場合は古い要求を破棄
    if (seq !== generateSeq) return;
    await designerDestroy();
    await nextTick();
    if (targetElm.value === null) {
      throw new Error("Designer用のHTML Elementが捕捉できませんでした");
    }
    const d = new Designer({
      domContainer: targetElm.value,
      template: ObjectCopy(template ?? InitPdfTemplate()),
      // NOTE: font はバイナリを含むため ObjectCopy(JSON) しないこと
      options: { font, lang: "ja", zoomLevel: 1, sidebarOpen: true },
      plugins: {
        text: text,
        "QR Code": barcodes.qrcode,
        Image: image,
      },
    });
    /** デザイナー側からのテンプレート変更イベント */
    d.onChangeTemplate((t) => {
      templateData.value = ObjectCopy(t) as PdfTemplate;
      scheduleAutoSync();
    });
    designer.value = d;
  } catch (err) {
    console.error("generateDesigner", err);
    loadError.value = err instanceof Error ? err.message : String(err);
    Toast.Error(loadError.value, "エディタの初期化に失敗しました", 5000);
  } finally {
    if (seq === generateSeq) isLoading.value = false;
  }
};

/** デザイナーを破棄 */
const designerDestroy = async () => {
  if (designer.value !== null) {
    designer.value.destroy();
    designer.value = null;
  }
};

/**
 * デザイナーのテンプレートを差し替える
 * - 表示中のページと選択状態を維持する
 */
const applyTemplate = (template: PdfTemplate) => {
  const d = designer.value;
  if (d === null) return;
  let selected: { name: string; pageIndex: number }[] = [];
  try {
    selected = d.getSelectedSchemas().map((s) => ({
      name: s.name,
      pageIndex: s.pageIndex,
    }));
  } catch {
    selected = [];
  }
  d.updateTemplate(ObjectCopy(template), { page: d.getPageCursor() });
  if (selected.length > 0) restoreSelection(d, selected);
};

/**
 * 選択状態を復元する
 * - updateTemplate 後、pdfme(React) 側はベースPDFの読込等を非同期で行うため、
 *   選択が反映されるまで短い間隔で再試行する
 */
const restoreSelection = (
  d: Designer,
  selected: { name: string; pageIndex: number }[],
  retry = 20
) => {
  setTimeout(() => {
    if (designer.value !== d) return;
    try {
      d.selectSchemas(selected, { scroll: false });
      if (d.getSelectedSchemas().length > 0) return;
    } catch {
      // 選択復元は失敗しても編集に影響しない
    }
    if (retry > 0) restoreSelection(d, selected, retry - 1);
  }, 50);
};

// --------------------------------------------------------
// List系

/**
 * meta.list の定義に従ってリスト要素を再生成し、デザイナーへ反映する
 * - 変化がない場合はデザイナーを更新しない（Undo履歴・選択状態を維持）
 * @param removeKeys 複製を削除するキー（基準要素 *0 は残る）
 */
const syncList = (removeKeys: string[] = []) => {
  const d = designer.value;
  if (d === null) return;
  try {
    const template = d.getTemplate() as PdfTemplate;
    const firstPage = template.schemas[0];
    if (!firstPage) return;
    const next = BuildListSchema(firstPage, metaData.value.list, removeKeys);
    if (StableStringify(next) === StableStringify(firstPage)) {
      refleshTemplateData();
      return;
    }
    applyTemplate({ ...template, schemas: [next, ...template.schemas.slice(1)] });
  } catch (err) {
    console.error("syncList", err);
  }
};

// --------------------------------------------------------
// 基準要素への自動追従

/** 基準要素の変更に合わせてリスト要素を自動で再生成する */
const autoFollow = useLocalStorage("pdfme-editor:auto-follow", true);
let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let autoSyncPending = false;
let isPointerDown = false;

const isEditingInDesigner = () => {
  const active = document.activeElement;
  if (!active || !targetElm.value?.contains(active)) return false;
  return active.matches(
    "input, textarea, select, [contenteditable=''], [contenteditable='true']"
  );
};

const scheduleAutoSync = () => {
  if (!autoFollow.value || metaData.value.list.length === 0) return;
  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(runAutoSync, 200);
};

const runAutoSync = () => {
  autoSyncTimer = null;
  // ドラッグ中・プロパティ入力中は、テンプレートを差し替えると操作が中断されるため後回し
  if (isPointerDown || isEditingInDesigner()) {
    autoSyncPending = true;
    return;
  }
  autoSyncPending = false;
  syncList();
};

const resumeAutoSync = () => {
  if (!autoSyncPending) return;
  // focusout 直後は activeElement が確定していないため1フレーム待つ
  requestAnimationFrame(() => scheduleAutoSync());
};

watch(autoFollow, (v) => {
  if (v) syncList();
});

onMounted(() => {
  const onPointerDown = () => (isPointerDown = true);
  const onPointerUp = () => {
    isPointerDown = false;
    resumeAutoSync();
  };
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("focusout", resumeAutoSync, true);
  onBeforeUnmount(() => {
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("focusout", resumeAutoSync, true);
    if (autoSyncTimer) clearTimeout(autoSyncTimer);
  });
});

/**
 *  要素のうちListに含まれるもの
 */
const selectedItemList = computed<string[]>(() => {
  return metaData.value.list.reduce((ret, row) => {
    ret.push(...row.targetList);
    return ret;
  }, [] as string[]);
});

/**
 * List管理していないschema要素のリスト
 * - List管理化できる要素の名称に指定がある
 * - 名称ルール：「数値以外＋0」となっていること
 */
const unSelectedItemList = computed<{ id: string; text: string }[]>(() => {
  if (!designer.value) return [];
  const template = templateData.value;
  if (template.schemas.length === 0) return [];
  const schema = template.schemas[0];
  if (!schema) return [];
  const excludeList = selectedItemList.value;
  return schema
    .reduce((ret, row) => {
      if (row.type !== "text") return ret;
      if (/[^0-9０-９]0$/.test(row.name) && !excludeList.includes(row.name)) {
        ret.push({ id: row.name, text: row.name });
      }
      return ret;
    }, [] as { id: string; text: string }[])
    .sort((a, b) => {
      if (a.text > b.text) {
        return 1;
      } else if (a.text < b.text) {
        return -1;
      }
      return 0;
    });
});

// --------------------------------------------------------
/** リストグループを削除 */
const removeListItem = (row: PdfTemplateListRow, index: number) => {
  metaData.value.list = metaData.value.list.filter((_, i) => i !== index);
  syncList(row.targetList.map((name) => ListBaseKey(name)));
};

/** リストグループの追加 */
const addListItem = () => {
  metaData.value.list.push(InitPdfTemplateListRow());
};
// --------------------------------------------------------

/** targetListに項目を追加する */
const targetListAdd = (row: PdfTemplateListRow, value: string | null) => {
  if (value === null) return;
  const list = ObjectCopy(row.targetList);
  list.push(value);
  row.targetList = list.sort();
  syncList();
};

/** targetListに追加済の項目を削除する */
const targetListItemRemove = (row: PdfTemplateListRow, name: string) => {
  row.targetList = row.targetList.filter((key) => key !== name);
  syncList([ListBaseKey(name)]);
};

// --------------------------------------------------------
// --------------------------------------------------------
// ファイル操作系

// テンプレート変更
const {
  open: jsonFileSelect,
  onChange: onChangeJsonFileSelect,
  reset: resetJsonFileSelect,
} = useFileDialog({
  accept: ".json",
  directory: false,
});

onChangeJsonFileSelect(async (files) => {
  try {
    if (!files || files?.length === 0) return;
    const file = files[0];
    if (!file) return;
    const text = await FileToText(file);
    const templateJson = JSON.parse(text);
    const { template, meta } = SetTemplateTypeSafe(templateJson);
    fileName.value = file.name.replace(/\.json$/, "");
    setData(template, meta);
    await generateDesigner(template);
    // pdfme のバージョン情報等が付与された状態を変更前の基準とする
    if (designer.value) {
      const t = ObjectCopy(designer.value.getTemplate()) as PdfTemplate;
      templateData.value = t;
      templateDiff.value = ObjectCopy(t);
    }
  } catch (err) {
    console.error("onChangeJsonFileSelect", err);
    Toast.Error("JSONファイルを読み込めませんでした", "テンプレート変更", 3000);
  } finally {
    resetJsonFileSelect();
  }
});

const {
  open: basePdfFileSelect,
  onChange: onChangeBasePdfSelect,
  reset: resetBasePdfSelect,
} = useFileDialog({
  accept: "application/pdf",
  directory: false,
});

// BasePDFの変更
onChangeBasePdfSelect(async (files) => {
  try {
    if (!files || files?.length === 0) return;
    const file = files[0];
    if (!file) return;
    const dataUrl = await FileToDataUrl(file);
    if (!designer.value) return;
    const template = ObjectCopy(designer.value.getTemplate()) as PdfTemplate;
    template.basePdf = dataUrl;
    applyTemplate(template);
  } catch (err) {
    console.error("onChangeBasePdfSelect", err);
  } finally {
    resetBasePdfSelect();
  }
});

const downloadTemplateJson = () => {
  if (!designer.value) return;
  // リスト要素を最新の基準要素に揃えてから出力する
  syncList();
  const template = ObjectCopy(designer.value.getTemplate()) as PdfTemplate;
  metaData.value.updateAt = Dayjs().format("");
  template.meta = ObjectCopy(metaData.value);
  const fileText = JSON.stringify(template, null, 3);
  const blob = new Blob([fileText], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.setAttribute("href", url);
  a.setAttribute("download", fileName.value + ".json");
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setData(template, metaData.value);
};
// --------------------------------------------------------
// --------------------------------------------------------
onMounted(async () => {
  await nextTick();
  generateDesigner();
});
onBeforeUnmount(() => {
  generateSeq++;
  designerDestroy();
});
// --------------------------------------------------------
const overlayIsOpen = ref(false);
const openOverlay = () => {
  if (!designer.value) return;
  refleshTemplateData();
  overlayIsOpen.value = true;
};
const closeOverlay = () => {
  if (!designer.value) return;
  overlayIsOpen.value = false;
  syncList();
};
const toggleOverlay = () => {
  if (overlayIsOpen.value) closeOverlay();
  else openOverlay();
};
const manualFlush = () => {
  syncList();
};

/** リスト管理対象の要素数（パネル開閉ボタンのバッジ表示用） */
const listTargetCount = computed(() => selectedItemList.value.length);

// --------------------------------------------------------
// キーボードショートカット
// - Ctrl/Cmd + S : テンプレートJSONをダウンロード
// - Esc          : リスト設定パネルを閉じる
onMounted(() => {
  const onKeydown = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (hasChange.value) downloadTemplateJson();
      return;
    }
    if (e.key === "Escape" && overlayIsOpen.value) {
      closeOverlay();
    }
  };
  window.addEventListener("keydown", onKeydown);
  onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));
});

// --------------------------------------------------------
// [ Modal ]
interface Modal {
  typesDisplay: ModalControl;
}
const modal = reactive<Modal>({
  typesDisplay: InitModalControl(),
});
onMounted(() => InitModals(modal, nextTick));
modal.typesDisplay.showBefore = () => {
  manualFlush();
};

// --------------------------------------------------------
// 遷移ガード
onMounted(() => {
  const handler = (e: BeforeUnloadEvent) => {
    const hasUnsavedChanges = hasChange.value; //
    if (hasUnsavedChanges) {
      e.preventDefault();
      e.returnValue = ""; // Chromeなどでは空文字でOK
    }
  };
  window.addEventListener("beforeunload", handler);
  onBeforeUnmount(() => {
    window.removeEventListener("beforeunload", handler);
  });
});
</script>

<template>
  <div class="flex h-full flex-col bg-slate-100">
    <!-- ================= App Bar ================= -->
    <header
      class="relative z-10 flex h-14 flex-none items-center gap-3 border-b border-slate-200 bg-white px-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <!-- Brand -->
      <div class="flex flex-none items-center gap-2 pr-1">
        <div
          class="flex size-8 items-center justify-center rounded-lg bg-gradient-to-br from-main1 to-main0 text-white shadow-sm"
        >
          <i class="fa-solid fa-file-pdf text-sm"></i>
        </div>
        <span class="hidden text-[15px] font-bold tracking-tight text-slate-800 lg:inline">
          PDFME Editor
        </span>
      </div>

      <div class="h-6 w-px flex-none bg-slate-200"></div>

      <!-- File name -->
      <div class="flex min-w-0 items-center gap-2">
        <label
          class="group flex h-9 min-w-0 items-center rounded-lg border border-slate-200 bg-slate-50 pl-3 pr-2 transition focus-within:border-main2 focus-within:bg-white focus-within:ring-3 focus-within:ring-main2/15 hover:border-slate-300"
          title="保存時のファイル名"
        >
          <i class="fa-regular fa-file-lines mr-2 text-xs text-slate-400"></i>
          <input
            v-model="fileName"
            type="text"
            spellcheck="false"
            class="w-[10rem] min-w-0 bg-transparent text-sm font-medium text-slate-800 outline-none xl:w-[14rem]"
            placeholder="ファイル名"
          />
          <span class="text-xs text-slate-400">.json</span>
        </label>
        <span
          v-if="hasChange"
          class="hidden flex-none items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 ring-1 ring-amber-200 md:inline-flex"
          title="ダウンロードしていない変更があります"
        >
          <span class="size-1.5 rounded-full bg-amber-500"></span>
          未保存
        </span>
      </div>

      <div class="flex-1"></div>

      <!-- File actions -->
      <div class="flex flex-none items-center gap-1">
        <button
          type="button"
          class="tb-btn"
          title="テンプレート(JSON)を開く"
          @click="jsonFileSelect()"
        >
          <i class="fa-regular fa-folder-open"></i>
          <span class="tb-label">開く</span>
        </button>
        <button
          type="button"
          class="tb-btn"
          title="ベースPDFを差し替える"
          :disabled="!designer"
          @click="basePdfFileSelect()"
        >
          <i class="fa-regular fa-file-pdf"></i>
          <span class="tb-label">ベースPDF</span>
        </button>
      </div>

      <div class="h-6 w-px flex-none bg-slate-200"></div>

      <!-- Edit actions -->
      <div class="flex flex-none items-center gap-1">
        <button
          type="button"
          class="tb-btn"
          :title="
            autoFollow
              ? 'リスト要素を基準要素から再生成（自動追従ON）'
              : 'リスト要素を基準要素から再生成'
          "
          :disabled="!designer"
          @click="manualFlush"
        >
          <i class="fa-solid fa-bolt" :class="autoFollow ? '' : 'text-accent1'"></i>
          <span class="tb-label">反映</span>
        </button>
        <button
          type="button"
          class="tb-btn"
          title="入力データの型定義(TypeScript)を表示"
          :disabled="!designer"
          @click.stop="modal.typesDisplay.show()"
        >
          <i class="fa-solid fa-code"></i>
          <span class="tb-label">型定義</span>
        </button>
        <button
          type="button"
          class="tb-btn"
          :class="overlayIsOpen ? 'tb-btn-active' : ''"
          title="meta / リスト設定"
          :disabled="!designer"
          @click="toggleOverlay()"
        >
          <i class="fa-solid fa-list-ul"></i>
          <span class="tb-label">リスト設定</span>
          <span
            v-if="listTargetCount > 0"
            class="ml-0.5 min-w-[1.25rem] rounded-full bg-main1 px-1.5 text-center text-[11px] font-semibold leading-5 text-white"
          >
            {{ listTargetCount }}
          </span>
        </button>
      </div>

      <!-- Primary -->
      <button
        type="button"
        class="tb-btn-primary"
        title="テンプレートをダウンロード (Ctrl+S)"
        :disabled="!hasChange"
        @click="downloadTemplateJson"
      >
        <i class="fa-solid fa-download"></i>
        <span class="hidden sm:inline">ダウンロード</span>
        <kbd
          class="ml-1 hidden rounded border border-white/30 bg-white/10 px-1 font-sans text-[10px] font-medium leading-4 xl:inline"
        >
          Ctrl+S
        </kbd>
      </button>
    </header>

    <!-- ================= Designer ================= -->
    <main class="relative min-h-0 flex-1">
      <!-- pdfme(React) のマウント先。Vue の子要素は置かないこと -->
      <div ref="targetElm" class="h-full"></div>
      <Transition
        enter-from-class="opacity-0"
        leave-to-class="opacity-0"
        enter-active-class="transition-opacity duration-200"
        leave-active-class="transition-opacity duration-300"
      >
        <div
          v-if="isLoading || loadError"
          class="absolute inset-0 flex items-center justify-center bg-slate-100/85 backdrop-blur-sm"
        >
          <div
            v-if="loadError"
            class="w-[min(28rem,90vw)] rounded-2xl border border-red-100 bg-white p-6 text-center shadow-xl shadow-slate-900/5"
          >
            <div
              class="mx-auto flex size-11 items-center justify-center rounded-full bg-red-50 text-error"
            >
              <i class="fa-solid fa-triangle-exclamation"></i>
            </div>
            <div class="mt-3 font-semibold text-slate-800">
              エディタの初期化に失敗しました
            </div>
            <div class="mt-1 break-all text-sm text-slate-500">{{ loadError }}</div>
            <button
              type="button"
              class="tb-btn-primary mx-auto mt-5"
              @click="generateDesigner(templateData)"
            >
              <i class="fa-solid fa-rotate-right"></i>
              再試行
            </button>
          </div>
          <div
            v-else
            class="flex items-center gap-3 rounded-full bg-white px-5 py-3 text-sm font-medium text-slate-600 shadow-lg shadow-slate-900/5 ring-1 ring-slate-200"
          >
            <i class="fa-solid fa-circle-notch fa-spin text-main2"></i>
            エディタを読み込み中...
          </div>
        </div>
      </Transition>
    </main>

    <!-- ================= List / meta panel ================= -->
    <Teleport to="body">
      <Transition
        enter-from-class="opacity-0"
        leave-to-class="opacity-0"
        enter-active-class="transition-opacity duration-200"
        leave-active-class="transition-opacity duration-200"
      >
        <div
          v-if="overlayIsOpen"
          class="fixed inset-0 z-40 bg-slate-900/20 backdrop-blur-[2px]"
          @click.stop="closeOverlay()"
        ></div>
      </Transition>
      <aside
        class="fixed inset-y-0 right-0 z-50 flex w-[min(420px,100vw)] flex-col border-l border-slate-200 bg-slate-50 shadow-2xl shadow-slate-900/10 transition-transform duration-300 ease-out"
        :class="overlayIsOpen ? 'translate-x-0' : 'pointer-events-none translate-x-full'"
        :aria-hidden="!overlayIsOpen"
      >
        <!-- Panel header -->
        <div
          class="flex h-14 flex-none items-center gap-2 border-b border-slate-200 bg-white px-4"
        >
          <i class="fa-solid fa-list-ul text-main2"></i>
          <div class="flex-1 font-semibold text-slate-800">meta / リスト設定</div>
          <button
            type="button"
            class="flex size-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
            title="閉じる (Esc)"
            @click.stop="closeOverlay()"
          >
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <!-- Panel body -->
        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <!-- Note -->
          <section class="panel-card">
            <div class="panel-title">
              <i class="fa-regular fa-note-sticky"></i>
              備考
            </div>
            <Textarea v-model:data="metaData.note" headerless :rows="3" />
          </section>

          <!-- Auto follow -->
          <section class="panel-card">
            <label class="flex cursor-pointer items-start gap-3">
              <span class="flex-1">
                <span class="block text-sm font-semibold text-slate-800">
                  基準要素(*0)に自動追従
                </span>
                <span class="mt-0.5 block text-xs leading-relaxed text-slate-500">
                  基準要素を移動・変更すると、リスト要素を自動で再生成します。
                  OFF の場合はヘッダーの「反映」で手動反映します。
                </span>
              </span>
              <input v-model="autoFollow" type="checkbox" class="peer sr-only" />
              <span
                class="relative mt-0.5 h-6 w-11 flex-none rounded-full bg-slate-300 transition-colors peer-checked:bg-main1 peer-focus-visible:ring-3 peer-focus-visible:ring-main2/30 after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5"
              ></span>
            </label>
          </section>

          <!-- List groups -->
          <section>
            <div class="mb-2 flex items-center gap-2 px-1">
              <div class="flex-1 text-sm font-semibold text-slate-800">
                リストグループ
                <span class="ml-1 font-normal text-slate-400">
                  {{ metaData.list.length }}
                </span>
              </div>
              <button
                type="button"
                class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-main1 px-3 text-xs font-semibold text-white shadow-sm transition hover:bg-main0"
                @click.stop="addListItem()"
              >
                <i class="fa-solid fa-plus"></i>
                グループ追加
              </button>
            </div>

            <div
              v-if="metaData.list.length === 0"
              class="rounded-xl border border-dashed border-slate-300 bg-white/60 px-4 py-8 text-center"
            >
              <i class="fa-solid fa-layer-group text-2xl text-slate-300"></i>
              <div class="mt-2 text-sm font-medium text-slate-600">
                リストグループはまだありません
              </div>
              <div class="mt-1 text-xs leading-relaxed text-slate-500">
                名前が「〇〇0」で終わるテキスト要素（例: item0）を<br />
                基準要素として、行を繰り返し生成できます。
              </div>
            </div>

            <div class="space-y-3">
              <div
                v-for="(row, index) in metaData.list"
                :key="index"
                class="panel-card border-l-4 border-l-accent1"
              >
                <div class="mb-3 flex items-center gap-2">
                  <span
                    class="rounded-md bg-orange-50 px-2 py-0.5 text-xs font-semibold text-accent1 ring-1 ring-orange-200"
                  >
                    グループ {{ index + 1 }}
                  </span>
                  <span class="text-xs text-slate-400">
                    {{ row.targetList.length }} 要素 × {{ row.count }} 行
                  </span>
                  <div class="flex-1"></div>
                  <button
                    type="button"
                    class="flex size-7 items-center justify-center rounded-md text-slate-400 transition hover:bg-red-50 hover:text-error"
                    title="このグループを削除"
                    @click.stop="removeListItem(row, index)"
                  >
                    <i class="fa-regular fa-trash-can text-sm"></i>
                  </button>
                </div>

                <div class="grid grid-cols-2 gap-2">
                  <ValueBox
                    v-model:data="row.count"
                    label="行数 (count)"
                    :min="1"
                    :max="999"
                    :step="1"
                    :nullable="false"
                    :is-show-btn-control="true"
                    size="s"
                    @value-change="syncList()"
                  />
                  <ValueBox
                    v-model:data="row.span"
                    label="行間隔 (span)"
                    :min="0"
                    :max="50"
                    :step="0.01"
                    :nullable="false"
                    unit="mm"
                    :digits="2"
                    :is-show-btn-control="true"
                    size="s"
                    @value-change="syncList()"
                  />
                </div>

                <Select
                  :data="null"
                  class="mt-2"
                  label="対象要素を追加"
                  size="s"
                  :require="false"
                  :disabled="unSelectedItemList.length === 0"
                  :list="unSelectedItemList"
                  @update:data="(value) => targetListAdd(row, value)"
                />

                <div v-if="row.targetList.length > 0" class="mt-2 flex flex-wrap gap-1.5">
                  <span
                    v-for="targetName in row.targetList"
                    :key="targetName"
                    class="inline-flex items-center gap-1 rounded-full bg-main4/50 py-0.5 pl-2.5 pr-1 text-xs font-medium text-main0 ring-1 ring-main3"
                  >
                    {{ targetName }}
                    <button
                      type="button"
                      class="flex size-4 items-center justify-center rounded-full text-main1/70 transition hover:bg-error hover:text-white"
                      :title="`${targetName} をリストから外す`"
                      @click.stop="targetListItemRemove(row, targetName)"
                    >
                      <i class="fa-solid fa-xmark text-[10px]"></i>
                    </button>
                  </span>
                </div>
                <div v-else class="mt-2 text-xs text-slate-400">
                  対象要素が未選択です
                </div>
              </div>
            </div>
          </section>
        </div>
      </aside>
    </Teleport>

    <EditorTypesDisplay
      :modal-control="modal.typesDisplay"
      :template="templateData"
    />
  </div>
</template>

<style scoped>
@reference "~/assets/main.css";

.tb-btn {
  @apply inline-flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm font-medium text-slate-600 transition select-none
    hover:bg-slate-100 hover:text-slate-900
    focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-main2/30
    disabled:pointer-events-none disabled:opacity-40;
}
.tb-btn i {
  @apply w-4 text-center;
}
.tb-btn-active {
  @apply bg-main4/40 text-main0 hover:bg-main4/60;
}
.tb-label {
  @apply hidden lg:inline;
}
.tb-btn-primary {
  @apply inline-flex h-9 flex-none items-center gap-2 rounded-lg bg-main1 px-3.5 text-sm font-semibold text-white shadow-sm shadow-main0/20 transition select-none
    hover:bg-main0
    focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-main2/40
    disabled:pointer-events-none disabled:bg-slate-300 disabled:shadow-none;
}
.panel-card {
  @apply rounded-xl border border-slate-200 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)];
}
.panel-title {
  @apply mb-2 flex items-center gap-2 text-sm font-semibold text-slate-800;
}
.panel-title i {
  @apply text-slate-400;
}
</style>
